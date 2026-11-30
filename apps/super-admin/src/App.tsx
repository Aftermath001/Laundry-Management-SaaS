import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient, type Session } from "@supabase/supabase-js";
import {
  Activity, Building2, CircleDollarSign, LogOut, RefreshCw, ShieldCheck,
  Store, Users, WashingMachine, AlertCircle,
} from "lucide-react";

type Overview = {
  total_businesses: number;
  active_memberships: number;
  total_branches: number;
  total_orders: number;
  total_collected: number;
};
type Business = {
  id: string; name: string; slug: string; email: string | null;
  phone: string | null; status: "active" | "pending" | "suspended";
  created_at: string; branch_count: number; member_count: number; order_count: number;
};
type Identity = { authorization: { primary_role: string; is_platform_admin: boolean } };

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "");

const money = (amount: number) => new Intl.NumberFormat("en-KE", {
  style: "currency", currency: "KES", maximumFractionDigits: 0,
}).format(amount || 0);

export default function App() {
  const supabase = useMemo(() => {
    if (!supabaseUrl || !supabaseAnonKey) return null;
    return createClient(supabaseUrl, supabaseAnonKey);
  }, []);
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setChecking(false);
      return;
    }
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      setChecking(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setError("");
    });
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (!session || !apiBase) return;
    let active = true;
    async function load() {
      setLoadingData(true);
      setError("");
      try {
        const headers = { Authorization: `Bearer ${session!.access_token}` };
        const [identityResponse, overviewResponse, businessesResponse] = await Promise.all([
          fetch(`${apiBase}/v1/auth/me`, { headers }),
          fetch(`${apiBase}/v1/platform-admin/overview`, { headers }),
          fetch(`${apiBase}/v1/platform-admin/businesses`, { headers }),
        ]);
        const identityPayload = await identityResponse.json() as Identity & { message?: string };
        if (!identityResponse.ok) throw new Error(identityPayload.message || "Unable to verify platform role.");
        if (!identityPayload.authorization?.is_platform_admin || identityPayload.authorization.primary_role !== "platform_admin") {
          throw new Error("This account is not assigned the platform administrator role.");
        }
        const overviewPayload = await overviewResponse.json() as { overview?: Overview; message?: string };
        if (!overviewResponse.ok) throw new Error(overviewPayload.message || "Unable to load platform metrics.");
        const businessesPayload = await businessesResponse.json() as { businesses?: Business[]; message?: string };
        if (!businessesResponse.ok) throw new Error(businessesPayload.message || "Unable to load businesses.");
        if (active) {
          setOverview(overviewPayload.overview ?? null);
          setBusinesses(businessesPayload.businesses ?? []);
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Unable to load platform data.");
      } finally {
        if (active) setLoadingData(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [session]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setSubmitting(true);
    setError("");
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (signInError) setError(signInError.message);
    setSubmitting(false);
  }

  async function signOut() {
    await supabase?.auth.signOut();
    setOverview(null);
    setBusinesses([]);
  }

  if (!supabaseUrl || !supabaseAnonKey || !apiBase) {
    return <main className="config-screen"><div className="login-card"><ShieldCheck size={34} /><h1>Platform configuration required</h1><p>Copy <code>.env.example</code> to <code>.env</code> and set the Supabase URL, anon key and API base URL.</p></div></main>;
  }

  if (checking) return <main className="config-screen"><p>Checking administrator session…</p></main>;

  if (!session) {
    return <main className="login-screen">
      <section className="login-card">
        <div className="brand-mark"><WashingMachine size={25} /></div>
        <p className="eyebrow">LAUNDRYFLOW CONTROL PLANE</p>
        <h1>Platform administration</h1>
        <p className="muted">Sign in with an account assigned the platform administrator role.</p>
        <form onSubmit={signIn}>
          <label>Email address<input type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {error && <p className="error"><AlertCircle size={15} />{error}</p>}
          <button className="primary-button" disabled={submitting}>{submitting ? "Signing in…" : "Sign in securely"}</button>
        </form>
      </section>
    </main>;
  }

  return <div className="admin-layout">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><WashingMachine size={22} /></span><span><strong>LaundryFlow</strong><small>PLATFORM CONTROL</small></span></div>
      <div className="side-label">ADMINISTRATION</div>
      <div className="side-link active"><Activity size={17} />Platform overview</div>
      <div className="side-link"><Building2 size={17} />Businesses</div>
      <div className="side-note"><ShieldCheck size={16} /><span>Platform-level access is audited and restricted to authorized administrators.</span></div>
      <button className="signout" onClick={() => void signOut()}><LogOut size={16} />Sign out</button>
    </aside>
    <main className="main-content">
      <header className="topbar"><div><p className="eyebrow">CONTROL PLANE</p><h1>Platform overview</h1></div><div className="top-actions"><span className="admin-pill"><ShieldCheck size={14} />Platform admin</span><button className="icon-button" onClick={() => window.location.reload()} aria-label="Refresh"><RefreshCw size={16} /></button></div></header>
      {error && <div className="alert"><AlertCircle size={16} />{error}</div>}
      <section className="metric-grid">
        {[
          { label: "Registered businesses", value: overview?.total_businesses ?? "—", icon: Building2 },
          { label: "Active memberships", value: overview?.active_memberships ?? "—", icon: Users },
          { label: "Branches", value: overview?.total_branches ?? "—", icon: Store },
          { label: "Orders created", value: overview?.total_orders ?? "—", icon: Activity },
          { label: "Payments collected", value: overview ? money(overview.total_collected) : "—", icon: CircleDollarSign },
        ].map((metric) => <article className="metric-card" key={metric.label}><span className="metric-icon"><metric.icon size={19} /></span><p>{metric.label}</p><strong>{loadingData ? "…" : metric.value}</strong></article>)}
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2>Businesses</h2><p>Tenant overview across the LaundryFlow platform.</p></div><span className="record-count">{businesses.length} records</span></div>
        {loadingData ? <div className="loading">Loading platform data…</div> : businesses.length === 0 ? <div className="empty">No registered businesses found.</div> : <div className="table-wrap"><table><thead><tr><th>Business</th><th>Status</th><th>Branches</th><th>Members</th><th>Orders</th><th>Registered</th></tr></thead><tbody>{businesses.map((business) => <tr key={business.id}><td><strong>{business.name}</strong><small>{business.slug} · {business.email || business.phone || "No contact details"}</small></td><td><span className={`status ${business.status}`}>{business.status}</span></td><td>{business.branch_count}</td><td>{business.member_count}</td><td>{business.order_count}</td><td>{new Date(business.created_at).toLocaleDateString("en-KE")}</td></tr>)}</tbody></table></div>}
      </section>
      <footer>Platform administration · Access is enforced by the LaundryFlow API and Supabase policies.</footer>
    </main>
  </div>;
}
