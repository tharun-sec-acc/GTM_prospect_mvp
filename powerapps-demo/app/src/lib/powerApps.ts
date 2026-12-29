import { getContext, type IContext } from '@microsoft/power-apps/app'

const CONTEXT_TIMEOUT_MS = 3000

/**
 * Returns the Power Apps host context when the app is running inside the
 * Power Apps player, or null when running standalone (local `vite dev`,
 * static preview, tests). The host only exists inside apps.powerapps.com,
 * so outside it getContext() never resolves — race it against a timeout.
 */
export async function getPowerAppsContext(): Promise<IContext | null> {
  try {
    return await Promise.race([
      getContext(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Power Apps host timeout')), CONTEXT_TIMEOUT_MS),
      ),
    ])
  } catch {
    return null
  }
}
