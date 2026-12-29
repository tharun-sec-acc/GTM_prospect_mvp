import { getClient } from '@microsoft/power-apps/data'
import { dataSourcesInfo } from '../../.power/schemas/appschemas/dataSourcesInfo'

export interface DataverseAccount {
  accountid: string
  name: string
}

/**
 * Example Dataverse read through the Power Apps SDK client.
 *
 * This only works inside the Power Apps player after the app has been
 * initialized (`power-apps init`) and the `account` table added as a data
 * source (`power-apps add-data-source --api-id dataverse --resource-name account`).
 * Outside the host, or before a data source is registered, the call rejects —
 * callers should surface that as a friendly "not connected" state.
 */
export async function listDataverseAccounts(): Promise<DataverseAccount[]> {
  const client = getClient(dataSourcesInfo)
  const result = await client.retrieveMultipleRecordsAsync<DataverseAccount>('accounts', {
    select: ['accountid', 'name'],
    top: 10,
  })
  if (!result.success) {
    throw result.error ?? new Error('Dataverse query failed')
  }
  return result.data
}
