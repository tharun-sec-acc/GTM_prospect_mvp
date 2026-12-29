const DEFAULT_API_URL = 'http://localhost:8100'

function apiBaseUrl(): string {
  // Local development: VITE_SAMPLE_API_URL or the default localhost backend.
  // Inside Power Apps, browsers cannot call arbitrary hosts — point this at a
  // custom connector runtime URL instead (see powerapps-demo/README.md).
  const configured = import.meta.env.VITE_SAMPLE_API_URL
  return typeof configured === 'string' && configured.length > 0
    ? configured
    : DEFAULT_API_URL
}

export interface Company {
  id: string
  name: string
  domain: string | null
  industry: string | null
  country: string | null
  employees: number | null
  score: number | null
  updated_at: string
}

export async function listCompanies(query?: string): Promise<Company[]> {
  const params = new URLSearchParams({ limit: '50' })
  if (query) params.set('q', query)
  const response = await fetch(`${apiBaseUrl()}/companies?${params.toString()}`)
  if (!response.ok) {
    throw new Error(`Sample API returned HTTP ${response.status}`)
  }
  return (await response.json()) as Company[]
}
