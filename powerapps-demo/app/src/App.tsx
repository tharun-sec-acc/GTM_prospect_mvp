import { useEffect, useState } from 'react'
import type { IContext } from '@microsoft/power-apps/app'
import { getPowerAppsContext } from './lib/powerApps'
import { listCompanies, type Company } from './lib/sampleApi'
import { listDataverseAccounts, type DataverseAccount } from './services/dataverse'
import './App.css'

function PowerAppsCard({ context }: { context: IContext | null | undefined }) {
  if (context === undefined) {
    return <p className="muted">Checking for Power Apps host…</p>
  }
  if (context === null) {
    return (
      <>
        <span className="badge badge-local">Local dev — not inside Power Apps</span>
        <p className="muted">
          No host bridge was found, so user and app context are unavailable.
          Deploy with <code>power-apps push</code> and open the app in Power Apps to see real context.
        </p>
      </>
    )
  }
  return (
    <>
      <span className="badge badge-host">Running inside Power Apps</span>
      <dl className="kv">
        <dt>User</dt>
        <dd>{context.user.fullName ?? 'unknown'} ({context.user.userPrincipalName ?? 'no UPN'})</dd>
        <dt>Environment</dt>
        <dd>{context.app.environmentId}</dd>
        <dt>App ID</dt>
        <dd>{context.app.appId}</dd>
        <dt>Session</dt>
        <dd>{context.host.sessionId}</dd>
      </dl>
    </>
  )
}

function SampleApiCard() {
  const [query, setQuery] = useState('')
  const [companies, setCompanies] = useState<Company[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function refresh(nextQuery: string) {
    setLoading(true)
    setError(null)
    try {
      setCompanies(await listCompanies(nextQuery || undefined))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setCompanies(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <div className="row">
        <input
          type="search"
          placeholder="Filter companies…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void refresh(query)}
        />
        <button onClick={() => void refresh(query)} disabled={loading}>
          {loading ? 'Loading…' : 'Search'}
        </button>
      </div>
      {error && (
        <p className="error">
          Could not reach the sample API. Start it with{' '}
          <code>uvicorn main:app --port 8100</code> in <code>powerapps-demo/backend</code>, or set{' '}
          <code>VITE_SAMPLE_API_URL</code>.
        </p>
      )}
      {companies && (
        <table>
          <thead>
            <tr>
              <th>Company</th>
              <th>Industry</th>
              <th>Country</th>
              <th>Score</th>
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.id}>
                <td>
                  <strong>{c.name}</strong>
                  <div className="muted">{c.domain}</div>
                </td>
                <td>{c.industry}</td>
                <td>{c.country}</td>
                <td>{c.score ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function DataverseCard({ inPowerApps }: { inPowerApps: boolean }) {
  const [accounts, setAccounts] = useState<DataverseAccount[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      setAccounts(await listDataverseAccounts())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setAccounts(null)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      {!inPowerApps && (
        <p className="muted">
          Dataverse calls require the Power Apps host. After linking an environment, run{' '}
          <code>power-apps add-data-source --api-id dataverse --resource-name account</code> to
          generate the real data source registry (currently a stub).
        </p>
      )}
      <button onClick={() => void load()} disabled={loading || !inPowerApps}>
        {loading ? 'Querying…' : 'Load top 10 accounts'}
      </button>
      {error && <p className="error">{error}</p>}
      {accounts && (
        <ul>
          {accounts.map((a) => (
            <li key={a.accountid}>{a.name}</li>
          ))}
        </ul>
      )}
    </>
  )
}

function App() {
  const [context, setContext] = useState<IContext | null | undefined>(undefined)

  useEffect(() => {
    void getPowerAppsContext().then(setContext)
  }, [])

  return (
    <main className="page">
      <header>
        <h1>GTM Prospecting</h1>
        <p className="subtitle">Power Apps code app — deployment demo</p>
      </header>

      <section className="card">
        <h2>Power Apps host context</h2>
        <PowerAppsCard context={context} />
      </section>

      <section className="card">
        <h2>Sample backend (FastAPI)</h2>
        <SampleApiCard />
      </section>

      <section className="card">
        <h2>Dataverse via SDK</h2>
        <DataverseCard inPowerApps={context !== null && context !== undefined} />
      </section>
    </main>
  )
}

export default App
