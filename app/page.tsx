'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, MapPin, Check, Copy, Loader2, RefreshCw, Sparkles, ShieldCheck, Inbox, X, ArrowUpRight } from 'lucide-react';
import { PH_PROVINCES, PH_NICHES } from '@/lib/ph-discovery';
import type { DiscoverRequest, Lead, WebsiteStatus } from '@/types/lead';

type Section = 'discovery' | 'outreach';
type OutreachStatus = 'DRAFTED' | 'APPROVED' | 'QUEUED' | 'SENT' | 'FAILED' | 'BOUNCED' | 'REPLIED' | 'UNSUBSCRIBED' | 'SKIPPED' | 'DRY_RUN';
type OutreachDraft = {
  id: string;
  lead_id: string;
  email: string;
  subject: string;
  body: string;
  sender_name: string;
  sender_offer: string;
  status: OutreachStatus;
  send_after: string | null;
  last_error: string | null;
  created_at: string;
  lead?: { id: string; business_name: string; address: string; location_name: string | null; business_category: string | null; website_status: WebsiteStatus };
};
type OutreachSettings = { daily_cap: number; min_delay_seconds: number; max_delay_seconds: number; paused: boolean };

const inputClass = 'w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2.5 text-sm text-neutral-100 placeholder:text-neutral-600 outline-none transition focus:border-neutral-600 focus:ring-2 focus:ring-neutral-800';
const buttonClass = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900 px-3.5 py-2 text-sm text-neutral-300 transition hover:bg-neutral-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40';
const primaryClass = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-600 bg-neutral-100 px-3.5 py-2 text-sm font-medium text-neutral-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40';

function safeCell(value: string | null | undefined) {
  const text = String(value ?? '');
  const spreadsheetSafe = /^[\s]*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${spreadsheetSafe.replace(/"/g, '""')}"`;
}

function exportToCSV(leads: Lead[]) {
  const headers = ['Business Name', 'Address', 'Category', 'Phone', 'Website Status', 'Website URL', 'Email', 'Email Validation', 'Facebook', 'Instagram', 'Map', 'Priority', 'Opportunity Score', 'Audit Findings', 'Suggested Services', 'Checked At'];
  const rows = sortLeadsAZ(leads).map((lead) => [
    lead.business_name, lead.address, lead.business_category, lead.phone, lead.website_status,
    lead.website_url, lead.email, lead.email_validation_status, lead.facebook_url, lead.instagram_url, lead.google_maps_url, lead.website_audit?.priority, String(lead.website_audit?.score ?? ''), lead.website_audit?.findings.map(f=>f.evidence).join(' | '), lead.website_audit?.findings.map(f=>f.recommendation).join(' | '), lead.website_audit?.checked_at,
  ].map(safeCell).join(','));
  const blob = new Blob(['\uFEFF', [headers.map(safeCell).join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `leadhunter-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function sortLeadsAZ(leads: Lead[]) {
  return [...leads].sort((a, b) =>
    (b.website_audit?.score ?? -1) - (a.website_audit?.score ?? -1) ||
    a.business_name.localeCompare(b.business_name, undefined, { sensitivity: 'base', numeric: true }) ||
    a.id.localeCompare(b.id),
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return <button className="rounded p-1 text-neutral-600 hover:bg-neutral-800 hover:text-neutral-200" title="Copy" aria-label="Copy" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { setCopied(false); }
  }}>{copied ? <Check size={14} /> : <Copy size={14} />}</button>;
}

function statusLabel(status: OutreachStatus) {
  return status.toLowerCase().replaceAll('_', ' ');
}

export default function Dashboard() {
  const [section, setSection] = useState<Section>('discovery');
  const [province, setProvince] = useState('Cavite');
  const [city, setCity] = useState('Bacoor City');
  const cities=PH_PROVINCES.find(p=>p.name===province)?.cities ?? [];
  const scanRequests=useRef(new Map<string,AbortController>());
  const stopRequested=useRef(false);
  const [resultLocation,setResultLocation]=useState('');
  const [lightTheme, setLightTheme] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [businessType, setBusinessType] = useState('all');
  const [tableSearch, setTableSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | WebsiteStatus>('ALL');
  const [validatedOnly, setValidatedOnly] = useState(false);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [searching, setSearching] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [enrichProgress, setEnrichProgress] = useState({ current: 0, total: 0 });
  const [hasSearched, setHasSearched] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

  const [adminToken, setAdminToken] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [senderName, setSenderName] = useState('');
  const [senderOffer, setSenderOffer] = useState('');
  const [drafts, setDrafts] = useState<OutreachDraft[]>([]);
  const [outreachSettings, setOutreachSettings] = useState<OutreachSettings | null>(null);
  const [suppressions, setSuppressions] = useState<Array<{ email: string; reason: string; created_at: string }>>([]);
  const [draftFilter, setDraftFilter] = useState('ALL');
  const [outreachBusy, setOutreachBusy] = useState(false);
  const [outreachError, setOutreachError] = useState('');
  const [outreachMessage, setOutreachMessage] = useState('');
  const [manualSuppression, setManualSuppression] = useState('');
  const [editDrafts, setEditDrafts] = useState<Record<string, { subject: string; body: string }>>({});

  const filteredLeads = useMemo(() => sortLeadsAZ(leads.filter((lead) => {
    if (priorityFilter !== 'ALL' && (lead.website_audit?.priority ?? 'unchecked') !== priorityFilter) return false;
    if (statusFilter !== 'ALL' && lead.website_status !== statusFilter) return false;
    if (validatedOnly && (lead.email_validation_status !== 'valid' || !lead.email)) return false;
    const term = tableSearch.trim().toLowerCase();
    if (!term) return true;
    return [lead.business_name, lead.address, lead.phone, lead.email, lead.business_category]
      .some((value) => value?.toLowerCase().includes(term));
  })), [leads, statusFilter, tableSearch, validatedOnly, priorityFilter]);
  const hasValidatedLeads = leads.some((lead) => lead.email_validation_status === 'valid' && Boolean(lead.email));
  const emptyResultsMessage = searching
    ? 'Searching OpenStreetMap…'
    : error
      ? 'No results are available because this search did not finish.'
      : !hasSearched
        ? 'Choose a place and business type to begin.'
        : leads.length === 0
          ? 'No businesses were found for this search.'
          : validatedOnly && !hasValidatedLeads
            ? 'No leads have validated emails yet. Turn off this filter to see all leads; email checks need a website.'
            : 'No results match these filters.';

  useEffect(() => {
    setLightTheme(localStorage.getItem('leadhunter-theme') === 'light');
    const token = sessionStorage.getItem('leadhunter-outreach-token') ?? '';
    setAdminToken(token);
    setSenderName(sessionStorage.getItem('leadhunter-sender-name') ?? '');
    setSenderOffer(sessionStorage.getItem('leadhunter-sender-offer') ?? '');
  }, []);

  const api = useCallback(async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    if (adminToken) headers.set('authorization', `Bearer ${adminToken}`);
    const response = await fetch(url, { ...init, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
    return data;
  }, [adminToken]);

  const loadOutreach = useCallback(async () => {
    if (!adminToken) return;
    setOutreachError('');
    try {
      const [draftData, suppressionData] = await Promise.all([
        api('/api/outreach/drafts'), api('/api/outreach/suppressions'),
      ]);
      setDrafts(draftData.drafts ?? []);
      setOutreachSettings(draftData.settings ?? null);
      setSuppressions(suppressionData.suppressions ?? []);
    } catch (err) {
      setOutreachError(err instanceof Error ? err.message : 'Could not load outreach data.');
    }
  }, [adminToken, api]);

  useEffect(() => { void loadOutreach(); }, [loadOutreach]);

  const loadSaved=useCallback(async()=>{
    setSearching(true);setError('');
    try {
      const response=await fetch('/api/discover');const data=await response.json();
      if(!response.ok)throw new Error(data.error ?? 'Could not load saved leads.');
      setLeads(data.leads ?? []);setHasSearched(true);setResultLocation('Saved leads across your searches');
      setNotice(data.storage==='local' ? 'Leads and audits are saved on this computer. Export a CSV for a portable copy.' : 'Loaded saved leads.');
    }catch(err){setError(err instanceof Error ? err.message : 'Could not load saved leads.');}
    finally{setSearching(false);}
  },[]);
  useEffect(()=>{void loadSaved();},[loadSaved]);

  const search = async () => {
    if (searching || enriching || busyIds.size) return;
    setSearching(true);
    setError('');
    setNotice('');
    setToast('');
    setLeads([]);
    setHasSearched(true);
    setPriorityFilter('ALL');setStatusFilter('ALL');setValidatedOnly(false);setTableSearch('');setResultLocation('');
    try {
      const payload: DiscoverRequest = {province, city, businessType};
      const response = await fetch('/api/discover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? `Search failed (${response.status}). Please try again.`);
      setLeads(data.leads ?? []); setNotice(data.warning ?? '');
      setResultLocation(data.scope?.displayName ?? `${city}, ${province}, Philippines`);
      if (data.leads?.length) setToast(`${data.leads.length} businesses found`);
      else setToast(data.message ?? 'No businesses found for this search.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Search failed.'); }
    finally { setSearching(false); }
  };

  const enrichOne = async (lead: Lead) => {
    const auditUrl=lead.website_url ?? lead.facebook_url ?? lead.instagram_url;
    if (!auditUrl || scanRequests.current.has(lead.id)) return false;
    const controller=new AbortController();scanRequests.current.set(lead.id,controller);
    setBusyIds((current) => new Set(current).add(lead.id));
    try {
      const response = await fetch('/api/enrich', { method: 'POST', signal:controller.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lead_id: lead.id, website_url: auditUrl }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? 'Could not check this website.');
      setLeads((current) => current.map((item) => item.id === lead.id ? { ...item, ...data, phone:data.phone ?? item.phone, email:data.email ?? item.email, facebook_url:data.facebook_url ?? item.facebook_url, instagram_url:data.instagram_url ?? item.instagram_url, email_validation_status:data.email ? data.email_validation_status : item.email_validation_status } : item));
      if (data.warning) setNotice(data.warning);
      setToast(data.email_validation_status==='valid' ? `Email domain checked for ${lead.business_name}` : `Checked ${lead.business_name}; review contact details`);
      return true;
    } catch (err) {if(!controller.signal.aborted)setToast(err instanceof Error ? err.message : 'Enrichment failed.');return false;}
    finally {scanRequests.current.delete(lead.id); setBusyIds((current) => { const next = new Set(current); next.delete(lead.id); return next; }); }
  };

  const enrichAll = async () => {
    const remaining = filteredLeads.filter((lead) => (lead.website_url || lead.facebook_url || lead.instagram_url) && !lead.website_audit);
    if (!remaining.length) { setToast('No websites need checking.'); return; }
    stopRequested.current=false;setEnriching(true); setEnrichProgress({ current: 0, total: remaining.length });
    let next=0,completed=0,failed=0;
    const worker=async()=>{while(!stopRequested.current && next<remaining.length){const lead=remaining[next++];if(await enrichOne(lead))completed++;else if(!stopRequested.current)failed++;setEnrichProgress(current=>({...current,current:current.current+1}));}};
    await Promise.all([worker(),worker()]);
    setEnriching(false); setToast(`${stopRequested.current ? 'Stopped.' : 'Checks finished.'} ${completed} checked${failed ? `; ${failed} failed; retry individually` : ''}.`);
  };

  const saveToken = () => {
    const token = tokenInput.trim();
    sessionStorage.setItem('leadhunter-outreach-token', token);
    setAdminToken(token); setTokenInput(''); setOutreachMessage('Access token saved for this browser session.');
  };

  const saveSenderDetails = () => {
    sessionStorage.setItem('leadhunter-sender-name', senderName);
    sessionStorage.setItem('leadhunter-sender-offer', senderOffer);
    setOutreachMessage('Sender details saved for this browser session.');
  };

  const runOutreachAction = async (action: string, fields: Record<string, unknown> = {}) => {
    setOutreachBusy(true); setOutreachError(''); setOutreachMessage('');
    try {
      const data = await api('/api/outreach/drafts', { method: 'POST', body: JSON.stringify({ action, ...fields }) });
      if (data.draft) {
        setDrafts((current) => action === 'generate' ? [data.draft, ...current] : current.map((draft) => draft.id === data.draft.id ? { ...draft, ...data.draft } : draft));
        setEditDrafts((current) => ({ ...current, [data.draft.id]: { subject: data.draft.subject, body: data.draft.body } }));
      }
      setOutreachMessage(data.message ?? (action === 'generate' ? 'Draft created. Review it before approving.' : 'Saved.'));
      await loadOutreach();
      return data;
    } catch (err) {
      setOutreachError(err instanceof Error ? err.message : 'Outreach action failed.');
      return null;
    } finally { setOutreachBusy(false); }
  };

  const generateDraft = async (leadId: string, replaceDraftId?: string) => {
    if (!senderName.trim() || !senderOffer.trim()) {
      setSection('outreach'); setOutreachError('Add your name and what you are offering before generating a draft.'); return;
    }
    setSection('outreach');
    await runOutreachAction('generate', { leadId, senderName: senderName.trim(), senderOffer: senderOffer.trim(), replaceDraftId });
  };

  const queueOne = async (draft: OutreachDraft) => {
    const queued = await runOutreachAction('send-one', { draftId: draft.id });
    if (!queued?.queued) return;
    setOutreachBusy(true);
    try {
      const result = await api('/api/outreach/dispatch');
      setOutreachMessage(result.dryRun ? 'Dry run recorded. No email was sent.' : 'Email processed.');
      await loadOutreach();
    } catch (err) { setOutreachError(err instanceof Error ? err.message : 'Could not process the queue.'); }
    finally { setOutreachBusy(false); }
  };

  const suppressAddress = async () => {
    if (!manualSuppression.trim()) return;
    setOutreachBusy(true); setOutreachError('');
    try {
      await api('/api/outreach/suppressions', { method: 'POST', body: JSON.stringify({ email: manualSuppression }) });
      setManualSuppression(''); setOutreachMessage('Address added to the suppression list.'); await loadOutreach();
    } catch (err) { setOutreachError(err instanceof Error ? err.message : 'Could not suppress address.'); }
    finally { setOutreachBusy(false); }
  };

  const filteredDrafts = drafts.filter((draft) => draftFilter === 'ALL' || draft.status === draftFilter);
  const statCount = (predicate: (lead: Lead) => boolean) => leads.filter(predicate).length;

  return (
    <main data-theme={lightTheme ? 'light' : 'dark'} className="min-h-screen bg-neutral-950 text-neutral-100">
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-7 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-6">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl border border-neutral-700 bg-neutral-900 text-neutral-300"><MapPin size={17} /></span>
              <h1 className="text-xl font-semibold tracking-tight">LeadHunter</h1>
            </div>
            <p className="mt-2 text-sm text-neutral-500">Find Philippine businesses you can help. Review the evidence, then reach out.</p>
          </div>
          <div className="flex rounded-lg border border-neutral-800 bg-neutral-900 p-1" role="tablist" aria-label="Workspace section">
            <button role="tab" aria-selected={section === 'discovery'} onClick={() => setSection('discovery')} className={`rounded-md px-3 py-2 text-sm ${section === 'discovery' ? 'bg-neutral-700 text-white' : 'text-neutral-400 hover:text-white'}`}>Discovery</button>
            <button role="tab" aria-selected={section === 'outreach'} onClick={() => setSection('outreach')} className={`rounded-md px-3 py-2 text-sm ${section === 'outreach' ? 'bg-neutral-700 text-white' : 'text-neutral-400 hover:text-white'}`}>Outreach <span className="ml-1 text-neutral-500">{drafts.length || ''}</span></button>
          </div>
        </header>

        {section === 'discovery' ? <>
          <section className="mt-7 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-sm font-medium text-neutral-100">Find your next client</h2><p className="mt-1 text-xs text-neutral-500">Choose a city and niche. Audit their websites, review opportunities, and export your shortlist.</p></div>
              <button className={buttonClass} onClick={() => {const next=!lightTheme;setLightTheme(next);localStorage.setItem('leadhunter-theme',next ? 'light' : 'dark');}}>{lightTheme ? 'Dark mode' : 'Light mode'}</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.15fr_auto]">
              <label className="text-xs text-neutral-500">Province / region<select disabled={searching || enriching} value={province} className={`${inputClass} mt-1.5`} onChange={event=>{setProvince(event.target.value);setCity(PH_PROVINCES.find(p=>p.name===event.target.value)?.cities[0] ?? '');}}>{PH_PROVINCES.map(p=><option key={p.name}>{p.name}</option>)}</select></label>
              <label className="text-xs text-neutral-500">City / municipality<select disabled={searching || enriching} className={`${inputClass} mt-1.5`} value={city} onChange={event=>setCity(event.target.value)}>{cities.map(item=><option key={item}>{item}</option>)}</select></label>
              <label className="text-xs text-neutral-500">Business type<select disabled={searching || enriching} className={`${inputClass} mt-1.5`} value={businessType} onChange={event=>setBusinessType(event.target.value)}>{PH_NICHES.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <button className={`${primaryClass} self-end`} onClick={()=>void search()} disabled={searching || enriching || busyIds.size>0}><Search size={15}/>{searching ? 'Loading...' : 'Search city'}</button>
            </div>
            <p className="mt-3 text-xs text-neutral-500">Searches can take up to 90 seconds. Map coverage varies; a missing website listing does not prove a business has no website.</p>
          </section>

          {error && <p role="alert" className="mt-4 rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-3 text-sm text-neutral-300">{error}</p>}
          {notice && <p role="status" className="mt-4 rounded-lg border border-neutral-800 bg-neutral-900 px-4 py-3 text-sm text-neutral-400">{notice}</p>}
          {toast && <div role="status" className="mt-4 flex items-center justify-between rounded-lg border border-neutral-800 bg-neutral-900 px-4 py-2.5 text-sm text-neutral-300">{toast}<button aria-label="Dismiss" onClick={() => setToast('')}><X size={14} /></button></div>}

          <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Businesses', leads.length], ['Websites', statCount((lead) => lead.website_status === 'CUSTOM_WEBSITE')],
              ['Validated emails', statCount((lead) => lead.email_validation_status === 'valid' && Boolean(lead.email))],
              ['High opportunity', statCount((lead) => lead.website_audit?.priority === 'high')],
            ].map(([label, value]) => <div key={label} className="rounded-lg border border-neutral-800 bg-neutral-900/40 px-4 py-3"><div className="text-lg font-medium text-neutral-100">{value}</div><div className="mt-1 text-xs text-neutral-500">{label}</div></div>)}
          </section>

          <section className="mt-7">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div><h2 className="text-sm font-medium">Results</h2><p className="mt-1 text-xs text-neutral-500">{filteredLeads.length} shown · {leads.length} found</p><p className="mt-1 text-xs text-neutral-500">{resultLocation}</p></div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex min-h-10 items-center gap-2 rounded-lg border border-neutral-800 px-3 text-xs text-neutral-400"><input type="checkbox" checked={validatedOnly} onChange={(event) => setValidatedOnly(event.target.checked)} className="accent-neutral-300" />Validated email only</label>
                <button className={buttonClass} onClick={() => void enrichAll()} disabled={enriching || searching || busyIds.size > 0 || !leads.length}><RefreshCw size={14} />{enriching ? `Checking ${enrichProgress.current}/${enrichProgress.total}` : 'Audit websites'}</button>
                {enriching && <button className={buttonClass} onClick={()=>{stopRequested.current=true;scanRequests.current.forEach(controller=>controller.abort());}}>Stop checks</button>}
                <button className={buttonClass} onClick={() => void loadSaved()} disabled={searching || enriching || busyIds.size>0}>Saved leads</button>
                <button className={buttonClass} onClick={() => exportToCSV(filteredLeads)} disabled={!filteredLeads.length}><Download size={14} />Export CSV</button>
              </div>
            </div>

            <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(180px,1fr)_auto_auto]">
              <label className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-600" /><input className={`${inputClass} pl-9`} value={tableSearch} onChange={(event) => setTableSearch(event.target.value)} placeholder="Filter by name, area or email" /></label>
              <select aria-label="Opportunity priority" className={`${inputClass} sm:w-48`} value={priorityFilter} onChange={event=>setPriorityFilter(event.target.value)}>
                <option value="ALL">All priorities</option><option value="high">High opportunity</option><option value="medium">Medium opportunity</option><option value="low">Low opportunity</option><option value="review">Needs manual review</option><option value="unchecked">Not audited</option>
              </select>
              <select aria-label="Website status" className={`${inputClass} sm:w-48`} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'ALL' | WebsiteStatus)}>
                <option value="ALL">All website statuses</option><option value="CUSTOM_WEBSITE">Has website</option><option value="NO_WEBSITE">No website</option><option value="FB_ONLY">Social page only</option><option value="DEAD_LINK">Broken listed URL</option>
              </select>
            </div>

            <div className="overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/30">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b border-neutral-800 bg-neutral-900/70 text-[11px] uppercase tracking-wide text-neutral-500"><tr><th className="px-4 py-3 font-medium">Business</th><th className="px-4 py-3 font-medium">Contact</th><th className="px-4 py-3 font-medium">Website</th><th className="px-4 py-3 font-medium">Opportunity / suggested service</th><th className="px-4 py-3 font-medium">Email check</th><th className="px-4 py-3 text-right font-medium">Actions</th></tr></thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {filteredLeads.map((lead) => <tr key={lead.id} className="transition hover:bg-neutral-900/70">
                      <td className="max-w-[280px] px-4 py-3.5"><div className="truncate font-medium text-neutral-200">{lead.business_name}</div><div className="mt-1 truncate text-xs text-neutral-500">{lead.address}</div></td>
                      <td className="px-4 py-3.5"><div className="flex items-center gap-1 text-xs text-neutral-300">{lead.email ? <>{lead.email}<CopyButton value={lead.email} /></> : <span className="text-neutral-600">No email found</span>}</div><div className="mt-1 text-xs text-neutral-600">{lead.phone ?? 'No phone listed'}</div></td>
                      <td className="px-4 py-3.5">{lead.website_url ? <a className="inline-flex max-w-[160px] items-center gap-1 truncate text-xs text-neutral-400 hover:text-white" href={lead.website_url} target="_blank" rel="noreferrer">{lead.website_url.replace(/^https?:\/\//, '')}<ArrowUpRight size={12} /></a> : <span className="text-xs text-neutral-600">{lead.website_status === 'FB_ONLY' ? 'Social only' : 'None listed'}</span>}<div className="mt-2 flex flex-wrap gap-2 text-xs text-neutral-400">{lead.facebook_url && <a href={lead.facebook_url} target="_blank" rel="noreferrer" className="underline">Facebook</a>}{lead.instagram_url && <a href={lead.instagram_url} target="_blank" rel="noreferrer" className="underline">Instagram</a>}{lead.google_maps_url && <a href={lead.google_maps_url} target="_blank" rel="noreferrer" className="underline">Map</a>}</div></td>
                      <td className="min-w-[250px] max-w-[360px] px-4 py-3.5 text-xs">
                        {lead.website_audit ? <details><summary className="cursor-pointer font-medium capitalize">{lead.website_audit.priority === 'review' ? 'Needs manual review' : `${lead.website_audit.priority} opportunity`} - {lead.website_audit.score}/100</summary>
                          <p className="mt-2 text-neutral-500">Checked {new Date(lead.website_audit.checked_at).toLocaleString()}. Automated HTML signals, not a visual verdict.</p>
                          {lead.website_audit.findings.length === 0 && <p className="mt-2">No issues found by these basic checks. Review in a browser before deciding on an offer.</p>}
                          <ul className="mt-2 space-y-3">{lead.website_audit.findings.map(finding=><li key={finding.code}><p>{finding.evidence}</p><p className="mt-1 text-neutral-400">Suggested service: {finding.recommendation}</p><p className="mt-1 text-neutral-500">{finding.confidence === 'needs_review' ? 'Verify manually before outreach' : 'Observed at check time'}</p></li>)}</ul>
                        </details> : <span className="text-neutral-500">{lead.website_status === 'NO_WEBSITE' ? 'Contact signal only; verify website availability manually.' : 'Not audited yet'}</span>}
                      </td>
                      <td className="px-4 py-3.5">{lead.email_validation_status === 'valid' ? <span className="text-xs text-neutral-300"><ShieldCheck size={13} className="mr-1 inline" />MX checked</span> : <span className="text-xs text-neutral-600">{lead.email ? 'Not validated' : '—'}</span>}</td>
                      <td className="px-4 py-3.5 text-right"><div className="flex justify-end gap-2">
                        {(lead.website_url || lead.facebook_url || lead.instagram_url) && <button className={`${buttonClass} min-h-8 px-2.5 py-1 text-xs`} onClick={() => void enrichOne(lead)} disabled={enriching || busyIds.has(lead.id)}>{busyIds.has(lead.id) ? <Loader2 className="animate-spin" size={13} /> : 'Audit'}</button>}
                        {lead.email_validation_status === 'valid' && <button className={`${buttonClass} min-h-8 px-2.5 py-1 text-xs`} onClick={() => void generateDraft(lead.id)} disabled={!adminToken}><Sparkles size={13} />Draft</button>}
                      </div></td>
                    </tr>)}
                    {!filteredLeads.length && <tr><td colSpan={6} className="px-6 py-14 text-center text-sm text-neutral-600">{emptyResultsMessage}</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            {!adminToken && <p className="mt-3 text-xs text-neutral-600">Email drafting is available from Outreach after access is configured.</p>}
          </section>
          <p className="mt-4 text-xs text-neutral-500">Business data: <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors (ODbL)</a>.</p>
        </> : <>
          <section className="mt-7 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.7fr)]">
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-4 sm:p-5">
              <div className="flex items-start gap-3"><span className="grid h-9 w-9 place-items-center rounded-lg border border-neutral-800 bg-neutral-950 text-neutral-400"><Inbox size={16} /></span><div><h2 className="text-sm font-medium">Review before outreach</h2><p className="mt-1 text-xs leading-5 text-neutral-500">Drafts use only saved lead facts and the sender details you provide. No email is sent without your approval.</p></div></div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-neutral-500">Your name<input className={`${inputClass} mt-1.5`} value={senderName} onChange={(event) => setSenderName(event.target.value)} placeholder="Name shown in the email" /></label>
                <label className="text-xs text-neutral-500 sm:row-span-2">What are you offering?<textarea className={`${inputClass} mt-1.5 min-h-28 resize-y`} value={senderOffer} onChange={(event) => setSenderOffer(event.target.value)} placeholder="Describe your offer using only facts you can stand behind." /></label>
                <div className="flex items-end"><button className={buttonClass} onClick={saveSenderDetails}>Save for this session</button></div>
              </div>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-4 sm:p-5">
              <h2 className="text-sm font-medium">Private access</h2><p className="mt-1 text-xs leading-5 text-neutral-500">This is the private Outreach admin token supplied by the site owner. It unlocks draft and suppression tools only; business discovery does not need it. Do not enter a Supabase or AI provider key.</p>
              <form className="mt-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); saveToken(); }}><input type="password" className={inputClass} value={tokenInput} onChange={(event) => setTokenInput(event.target.value)} placeholder={adminToken ? 'Outreach access is configured for this session' : 'Outreach admin token'} /><button className={primaryClass} type="submit">{adminToken ? 'Replace' : 'Unlock'}</button></form>
              {adminToken && <button className="mt-3 text-xs text-neutral-600 hover:text-neutral-300" onClick={() => { sessionStorage.removeItem('leadhunter-outreach-token'); setAdminToken(''); setDrafts([]); }}>Lock this session</button>}
            </div>
          </section>

          <section className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-900/30 px-4 py-3">
            <div className="flex flex-wrap items-center gap-3 text-sm text-neutral-300"><span className="h-2 w-2 rounded-full bg-neutral-500" />Dry-run mode{outreachSettings && <span className="text-xs text-neutral-500">Daily cap {outreachSettings.daily_cap}</span>}{outreachSettings?.paused && <span className="rounded border border-neutral-700 px-2 py-1 text-xs text-neutral-400">Paused after bounce checks</span>}</div>
            <div className="flex items-center gap-3"><p className="text-xs text-neutral-500">Queue actions are simulated and logged. No provider is selected, so nothing can be delivered.</p>{outreachSettings?.paused && <button className={buttonClass} disabled={outreachBusy} onClick={async () => { try { await api('/api/outreach/settings', { method: 'PATCH', body: JSON.stringify({ paused: false }) }); setOutreachMessage('Outreach queue resumed.'); await loadOutreach(); } catch (err) { setOutreachError(err instanceof Error ? err.message : 'Could not resume outreach.'); } }}>Resume</button>}</div>
          </section>

          {(outreachError || outreachMessage) && <div className="mt-4 space-y-2">{outreachError && <p role="alert" className="rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-3 text-sm text-neutral-300">{outreachError}</p>}{outreachMessage && <p role="status" className="rounded-lg border border-neutral-800 bg-neutral-900 px-4 py-3 text-sm text-neutral-400">{outreachMessage}</p>}</div>}

          <section className="mt-7">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-sm font-medium">Draft review</h2><p className="mt-1 text-xs text-neutral-500">{drafts.length} saved drafts · each draft needs approval before queueing</p></div><button className={primaryClass} disabled={!adminToken || outreachBusy || !drafts.some((draft) => draft.status === 'APPROVED')} onClick={async () => {
              const result = await runOutreachAction('send-approved');
              if (result) setOutreachMessage(`${result.message} ${result.queued} queued.`);
            }}>{outreachBusy && <Loader2 size={14} className="animate-spin" />}Send all approved</button></div>
            <div className="mb-3 flex flex-wrap gap-1.5">{['ALL', 'DRAFTED', 'APPROVED', 'QUEUED', 'DRY_RUN', 'SENT', 'FAILED', 'BOUNCED', 'REPLIED', 'UNSUBSCRIBED', 'SKIPPED'].map((status) => <button key={status} className={`rounded-md border px-2.5 py-1.5 text-xs capitalize ${draftFilter === status ? 'border-neutral-600 bg-neutral-800 text-white' : 'border-neutral-800 text-neutral-500 hover:text-neutral-200'}`} onClick={() => setDraftFilter(status)}>{status === 'ALL' ? `All (${drafts.length})` : statusLabel(status as OutreachStatus)}</button>)}</div>
            <div className="space-y-3">
              {filteredDrafts.map((draft) => {
                const edit = editDrafts[draft.id] ?? { subject: draft.subject, body: draft.body };
                return <article key={draft.id} className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-medium text-neutral-200">{draft.lead?.business_name ?? 'Business'}</h3><p className="mt-1 text-xs text-neutral-500">To {draft.email}{draft.lead?.location_name ? ` · ${draft.lead.location_name}` : ''}</p></div><span className="rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1 text-[11px] capitalize text-neutral-400">{statusLabel(draft.status)}</span></div>
                  {draft.status === 'DRAFTED' ? <div className="mt-4 space-y-3"><label className="block text-xs text-neutral-500">Subject<input className={`${inputClass} mt-1.5`} value={edit.subject} onChange={(event) => setEditDrafts((current) => ({ ...current, [draft.id]: { ...edit, subject: event.target.value } }))} /></label><label className="block text-xs text-neutral-500">Email<textarea className={`${inputClass} mt-1.5 min-h-44 resize-y leading-6`} value={edit.body} onChange={(event) => setEditDrafts((current) => ({ ...current, [draft.id]: { ...edit, body: event.target.value } }))} /></label><p className="text-xs text-neutral-600">Check every claim. A clear opt-out is required; an unsubscribe link and header are added if a provider is connected.</p><div className="flex flex-wrap gap-2"><button className={buttonClass} disabled={!adminToken || outreachBusy} onClick={() => void runOutreachAction('edit', { draftId: draft.id, ...edit })}>Save edits</button><button className={buttonClass} disabled={!adminToken || outreachBusy} onClick={() => void generateDraft(draft.lead_id, draft.id)}><RefreshCw size={13} />Regenerate</button><button className={buttonClass} disabled={!adminToken || outreachBusy} onClick={() => void runOutreachAction('skip', { draftId: draft.id })}>Skip</button><button className={primaryClass} disabled={!adminToken || outreachBusy} onClick={() => void runOutreachAction('approve', { draftId: draft.id })}><Check size={14} />Approve</button></div></div>
                    : <div className="mt-4"><div className="text-sm font-medium text-neutral-300">{draft.subject}</div><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-neutral-400">{draft.body}</p>{draft.last_error && <p className="mt-3 text-xs text-neutral-500">{draft.last_error}</p>}{draft.status === 'APPROVED' && <button className={`${buttonClass} mt-4`} disabled={!adminToken || outreachBusy} onClick={() => void queueOne(draft)}>Send this one</button>}{draft.status === 'QUEUED' && draft.send_after && <p className="mt-3 text-xs text-neutral-500">Scheduled for {new Date(draft.send_after).toLocaleString()}</p>}{draft.status === 'DRY_RUN' && <p className="mt-3 text-xs text-neutral-500">Logged in dry-run mode; this email was not sent.</p>}</div>}
                </article>;
              })}
              {adminToken && filteredDrafts.length === 0 && <div className="rounded-xl border border-dashed border-neutral-800 px-5 py-12 text-center text-sm text-neutral-600">No drafts in this view.</div>}
              {!adminToken && <div className="rounded-xl border border-dashed border-neutral-800 px-5 py-12 text-center text-sm text-neutral-600">Unlock outreach access to view the review queue.</div>}
            </div>
          </section>

          <details className="mt-7 rounded-xl border border-neutral-800 bg-neutral-900/30 p-4">
            <summary className="cursor-pointer text-sm text-neutral-300">Suppression list <span className="ml-1 text-neutral-600">{suppressions.length}</span></summary>
            <p className="mt-2 text-xs leading-5 text-neutral-500">Unsubscribed, hard-bounced, invalid, and manually suppressed addresses are excluded from approval and sending.</p>
            <div className="mt-4 flex gap-2"><input className={inputClass} value={manualSuppression} onChange={(event) => setManualSuppression(event.target.value)} placeholder="Add an address to suppress" /><button className={buttonClass} disabled={!adminToken || outreachBusy || !manualSuppression.trim()} onClick={() => void suppressAddress()}>Suppress</button></div>
            {suppressions.length > 0 && <ul className="mt-4 divide-y divide-neutral-800">{suppressions.map((item) => <li key={item.email} className="flex justify-between gap-3 py-2 text-xs"><span className="text-neutral-400">{item.email}</span><span className="capitalize text-neutral-600">{item.reason.replaceAll('_', ' ')}</span></li>)}</ul>}
          </details>
        </>}
      </div>
    </main>
  );
}
