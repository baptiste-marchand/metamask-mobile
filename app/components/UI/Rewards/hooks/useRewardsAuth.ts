import { useCallback, useState, useEffect } from 'react';
import { useSelector } from 'react-redux';
import { toHex } from '@metamask/controller-utils';
import { selectSelectedInternalAccountAddress } from '../../../../selectors/accountsController';
import { selectRewardsSubscription } from '../../../../selectors/rewardscontroller';
import { handleRewardsErrorMessage } from '../utils';
import Engine from '../../../../core/Engine';
import DevLogger from '../../../../core/SDKConnect/utils/DevLogger';
import { getSubscriptionToken } from '../../../../core/Engine/controllers/rewards-controller/utils/multi-subscription-token-vault';
import type { SubscriptionDto } from '../../../../core/Engine/controllers/rewards-controller/types';

export interface UseRewardsAuthResult {
  /**
   * Function to initiate the optin process
   */
  optin: () => Promise<void>;
  /**
   * Function to logout the current user
   */
  logout: () => Promise<void>;
  /**
   * Current account address
   */
  currentAccount: string | undefined;
  /**
   * Current subscription data
   */
  subscription: SubscriptionDto | null;
  /**
   * Whether the user is opted in (authenticated)
   */
  isOptIn: boolean;
  /**
   * Loading state for any ongoing operations
   */
  isLoading: boolean;
  /**
   * Error message from optin process
   */
  optinError: string | null;
  /**
   * Function to clear the optin error
   */
  clearOptinError: () => void;
}

/**
 * Custom hook to manage rewards authentication (optin/logout)
 * Uses the RewardsController and RewardsDataService for authentication operations
 */
export const useRewardsAuth = (): UseRewardsAuthResult => {
  const address = useSelector(selectSelectedInternalAccountAddress);
  const subscription = useSelector(selectRewardsSubscription);
  const [optinError, setOptinError] = useState<string | null>(null);
  const [optinLoading, setOptinLoading] = useState<boolean>(false);
  const [logoutLoading, setLogoutLoading] = useState<boolean>(false);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isAuthenticating, setIsAuthenticating] = useState<boolean>(false);

  // Reusable function to check authentication state
  const checkAuthState = useCallback(async () => {
    DevLogger.log('Rewards: Checking auth state');
    if (!address) {
      setIsAuthenticated(false);
      setIsAuthenticating(false);
      return;
    }
    setIsAuthenticating(true);
    try {
      const currentSubscriptionId = subscription?.id;

      if (currentSubscriptionId) {
        const tokenResult = await getSubscriptionToken(currentSubscriptionId);
        DevLogger.log('Rewards: Token result', tokenResult);
        setIsAuthenticated(tokenResult.success && !!tokenResult.token);
      } else {
        setIsAuthenticated(false);
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      DevLogger.log('Rewards: Failed to check auth state', errorMessage);
      setIsAuthenticated(false);
    } finally {
      setIsAuthenticating(false);
    }
  }, [address, subscription?.id]);

  const handleOptin = useCallback(async () => {
    if (!address) {
      DevLogger.log('Rewards: No address available for optin');
      return;
    }

    try {
      setOptinLoading(true);
      setOptinError(null);

      DevLogger.log('Rewards: Starting optin process', {
        address: address.substring(0, 8) + '...',
      });

      // Use rewards data service directly
      const rewardsDataService = Engine.context.RewardsDataService;
      if (!rewardsDataService) {
        throw new Error('Rewards data service not available');
      }

      DevLogger.log('Rewards: Generating challenge...');
      const challengeResponse = await rewardsDataService.generateChallenge({
        address,
      });

      // Try different encoding approaches to handle potential character issues
      let hexMessage;
      try {
        // First try: direct toHex conversion
        hexMessage = toHex(challengeResponse.message);
      } catch (error) {
        // Fallback: use Buffer to convert to hex if toHex fails
        hexMessage =
          '0x' + Buffer.from(challengeResponse.message, 'utf8').toString('hex');
      }

      // Use KeyringController for silent signature
      const signature =
        await Engine.context.KeyringController.signPersonalMessage({
          data: hexMessage,
          from: address,
        });

      DevLogger.log('Rewards: Submitting optin with signature...');
      await rewardsDataService.optin({
        challengeId: challengeResponse.id,
        signature,
      });

      DevLogger.log('Rewards: Optin successful, checking auth state...');
      checkAuthState();
    } catch (error) {
      const errorMessage = handleRewardsErrorMessage(error);
      DevLogger.log('Rewards: Optin failed', errorMessage);
      setOptinError(errorMessage);
    } finally {
      setOptinLoading(false);
    }
  }, [address, checkAuthState]);

  const handleLogout = useCallback(async () => {
    try {
      setLogoutLoading(true);
      const rewardsDataService = Engine.context.RewardsDataService;
      if (!rewardsDataService) {
        throw new Error('Rewards data service not available');
      }
      const subscriptionId = subscription?.id;
      await rewardsDataService.logout(subscriptionId);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      DevLogger.log('Rewards: Logout failed', errorMessage);
    } finally {
      setLogoutLoading(false);
    }
  }, [subscription?.id]);

  const clearOptinError = useCallback(() => setOptinError(null), []);

  // Check authentication state when address changes
  useEffect(() => {
    checkAuthState();
  }, [checkAuthState, address]);

  return {
    optin: handleOptin,
    logout: handleLogout,
    currentAccount: address,
    subscription: subscription || null,
    isOptIn: isAuthenticated,
    isLoading: optinLoading || logoutLoading || isAuthenticating,
    optinError,
    clearOptinError,
  };
};
