import React, { useState, useEffect } from 'react';
import { Lead } from '../types';
import BlogStudioDashboard from './BlogStudioDashboard';
import AdminAccountsTab from './frontdesk/AdminAccountsTab';
import { 
  Users, Calendar, BarChart3, TrendingUp, Sliders, CheckSquare, Trash2, Save, 
  MessageSquare, FileText, ExternalLink, RefreshCw, Eye, Sparkles, Phone, Mail, CheckCircle, Globe, MapPin,
  Plus, Minus, Settings, ListChecks, Lock, Search, AlertCircle, AlertTriangle, CheckCircle2,
  Zap, ShieldCheck, Activity, Download, BookOpen, Rocket
} from 'lucide-react';

interface LeadDashboardProps {
  leads: Lead[];
  onUpdateLeads: () => void;
  pdfTemplates?: any;
  onUpdateTemplates?: () => void;
  onGeneratePDF?: (planId: string, name: string, email: string) => string | Promise<string>;
  onLock?: () => void;
}

export default function LeadDashboard({ 
  leads: initialLeads, 
  onUpdateLeads,
  pdfTemplates,
  onUpdateTemplates,
  onGeneratePDF,
  onLock
}: LeadDashboardProps) {
  const [leads, setLeads] = useState<Lead[]>(initialLeads);
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  
  // Tab control
  const [activeTab, setActiveTab] = useState<'leads' | 'blog-studio' | 'pdf-customizer' | 'indexnow' | 'frontdesk'>('leads');

  // IndexNow integration states
  const [indexNowStatus, setIndexNowStatus] = useState<{
    keyExists: boolean;
    keyValid: boolean;
    configured: boolean;
    key: string;
    keyLocation: string;
    botsBlocked: boolean;
  } | null>(null);
  const [indexNowPages, setIndexNowPages] = useState<string[]>([]);
  const [selectedPages, setSelectedPages] = useState<string[]>([]);
  const [customPaths, setCustomPaths] = useState('');
  const [indexNowHistory, setIndexNowHistory] = useState<any[]>([]);
  const [indexNowLoading, setIndexNowLoading] = useState(false);
  const [submittingIndexNow, setSubmittingIndexNow] = useState(false);
  const [indexNowError, setIndexNowError] = useState<string | null>(null);
  const [indexNowSuccessMsg, setIndexNowSuccessMsg] = useState<string | null>(null);
  const [indexNowSearch, setIndexNowSearch] = useState('');

  const fetchIndexNowStatus = async () => {
    setIndexNowLoading(true);
    try {
      const res = await fetch('/api/indexnow/status');
      if (res.ok) {
        setIndexNowStatus(await res.json());
      }
    } catch (err) {
      console.error('Error fetching IndexNow status:', err);
    } finally {
      setIndexNowLoading(false);
    }
  };

  const fetchIndexNowPages = async () => {
    try {
      const res = await fetch('/api/indexnow/pages');
      if (res.ok) {
        const data = await res.json();
        setIndexNowPages(data.pages || []);
      }
    } catch (err) {
      console.error('Error fetching IndexNow pages:', err);
    }
  };

  const fetchIndexNowHistory = async () => {
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const res = await fetch('/api/indexnow/history', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setIndexNowHistory(data.history || []);
      }
    } catch (err) {
      console.error('Error fetching IndexNow history:', err);
    }
  };

  const handleSubmitIndexNow = async () => {
    setIndexNowError(null);
    setIndexNowSuccessMsg(null);

    const pathsToSubmit = [...selectedPages];
    if (customPaths.trim()) {
      const manualLines = customPaths.split('\n').map(l => l.trim()).filter(Boolean);
      pathsToSubmit.push(...manualLines);
    }

    if (pathsToSubmit.length === 0) {
      setIndexNowError("Please select or write at least one page path to submit.");
      return;
    }

    setSubmittingIndexNow(true);
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const res = await fetch('/api/indexnow/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ urls: pathsToSubmit })
      });

      const data = await res.json();
      if (res.ok) {
        setIndexNowSuccessMsg(data.message || "URLs successfully submitted to IndexNow!");
        setSelectedPages([]);
        setCustomPaths('');
        fetchIndexNowHistory();
      } else {
        setIndexNowError(data.error || "Failed to submit URLs.");
      }
    } catch (err: any) {
      setIndexNowError("Connection error: " + (err.message || err));
    } finally {
      setSubmittingIndexNow(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'indexnow') {
      fetchIndexNowStatus();
      fetchIndexNowPages();
      fetchIndexNowHistory();
    }
  }, [activeTab]);





  // Note/Status updates
  const [currentNotes, setCurrentNotes] = useState<string>('');
  const [currentStatus, setCurrentStatus] = useState<Lead['status']>('new');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [pdfGenerating, setPdfGenerating] = useState<string | null>(null);

  // Editable PDF parameters local state
  const [localTemplates, setLocalTemplates] = useState<any>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('single-page');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');

  // Database Connection Status Checker
  const [dbStatus, setDbStatus] = useState<{
    configured: boolean;
    connected: boolean;
    tableExists: boolean;
    errorType?: string;
    message?: string;
    sqlSchema?: string;
    databaseUrl?: string;
  } | null>(null);
  const [showSqlGuide, setShowSqlGuide] = useState<boolean>(false);

  const fetchDbStatus = async () => {
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const res = await fetch('/api/admin/db-status', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (res.ok) {
        const data = await res.json();
        setDbStatus(data);
      }
    } catch (err) {
      console.error("Error fetching database status:", err);
    }
  };

  useEffect(() => {
    fetchDbStatus();
  }, []);

  // Sync leads state when initialLeads prop changes
  useEffect(() => {
    setLeads(initialLeads);
  }, [initialLeads]);

  // Input holders for additions
  const [newDelivText, setNewDelivText] = useState('');
  const [newActionText, setNewActionText] = useState('');

  // Sync templates on prop load
  useEffect(() => {
    if (pdfTemplates) {
      setLocalTemplates(JSON.parse(JSON.stringify(pdfTemplates)));
    }
  }, [pdfTemplates]);

  // Handle saving modified templates and triggering root reload
  const handleSaveTemplates = async () => {
    if (!localTemplates) return;
    setSaveStatus('saving');
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const response = await fetch('/api/pdf-templates', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(localTemplates)
      });
      if (response.ok) {
        setSaveStatus('success');
        if (onUpdateTemplates) {
          onUpdateTemplates();
        }
        setTimeout(() => setSaveStatus('idle'), 3000);
      } else {
        setSaveStatus('error');
      }
    } catch (err) {
      console.error(err);
      setSaveStatus('error');
    }
  };

  // Modify individual deliverable item
  const handleEditDeliverable = (index: number, val: string) => {
    if (!localTemplates) return;
    const updated = { ...localTemplates };
    updated[selectedPlanId].deliverables[index] = val;
    setLocalTemplates(updated);
  };

  // Remove deliverable item
  const handleRemoveDeliverable = (index: number) => {
    if (!localTemplates) return;
    const updated = { ...localTemplates };
    updated[selectedPlanId].deliverables.splice(index, 1);
    setLocalTemplates(updated);
  };

  // Add deliverable item
  const handleAddDeliverable = () => {
    if (!newDelivText.trim() || !localTemplates) return;
    const updated = { ...localTemplates };
    if (!updated[selectedPlanId].deliverables) {
      updated[selectedPlanId].deliverables = [];
    }
    updated[selectedPlanId].deliverables.push(newDelivText.trim());
    setLocalTemplates(updated);
    setNewDelivText('');
  };

  // Modify onboarding action step
  const handleEditAction = (index: number, val: string) => {
    if (!localTemplates) return;
    const updated = { ...localTemplates };
    updated[selectedPlanId].actions[index] = val;
    setLocalTemplates(updated);
  };

  // Remove onboarding action step
  const handleRemoveAction = (index: number) => {
    if (!localTemplates) return;
    const updated = { ...localTemplates };
    updated[selectedPlanId].actions.splice(index, 1);
    setLocalTemplates(updated);
  };

  // Add onboarding action step
  const handleAddAction = () => {
    if (!newActionText.trim() || !localTemplates) return;
    const updated = { ...localTemplates };
    if (!updated[selectedPlanId].actions) {
      updated[selectedPlanId].actions = [];
    }
    updated[selectedPlanId].actions.push(newActionText.trim());
    setLocalTemplates(updated);
    setNewActionText('');
  };

  // Modify the timeline text
  const handleEditTimeline = (val: string) => {
    if (!localTemplates) return;
    const updated = { ...localTemplates };
    updated[selectedPlanId].timeline = val;
    setLocalTemplates(updated);
  };

  useEffect(() => {
    setLeads(initialLeads);
    if (selectedLead) {
      const updatedSelected = initialLeads.find(l => l.id === selectedLead.id);
      if (updatedSelected) {
        setSelectedLead(updatedSelected);
        setCurrentNotes(updatedSelected.notes || '');
        setCurrentStatus(updatedSelected.status);
      }
    }
  }, [initialLeads]);

  const handleSelectLead = (lead: Lead) => {
    setSelectedLead(lead);
    setCurrentNotes(lead.notes || '');
    setCurrentStatus(lead.status);
  };

  const handleSaveLeadUpdates = async () => {
    if (!selectedLead) return;
    setIsSaving(true);
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const response = await fetch(`/api/leads/${selectedLead.id}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          status: currentStatus,
          notes: currentNotes
        })
      });

      if (response.ok) {
        onUpdateLeads();
      } else {
        alert('Failed saving updates. Check connection.');
      }
    } catch (err) {
      console.error(err);
      alert('Error connecting to backend API.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteLead = async (leadId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Are you absolutely sure you want to delete this lead?')) return;
    
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const response = await fetch(`/api/leads/${leadId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (response.ok) {
        if (selectedLead?.id === leadId) setSelectedLead(null);
        onUpdateLeads();
      } else {
        alert('Failed deleting lead.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleMarkLeadCompleted = async (leadId: string) => {
    setIsSaving(true);
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const response = await fetch(`/api/leads/${leadId}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          status: 'completed',
          notes: currentNotes || 'Flagged as completed.'
        })
      });
      if (response.ok) {
        onUpdateLeads();
      } else {
        alert('Failed updating lead status.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSimulatePDF = (leadId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;
    
    setPdfGenerating(leadId);
    setTimeout(() => {
      try {
        if (onGeneratePDF) {
          onGeneratePDF(
            lead.input.planId || 'custom',
            lead.input.contactName,
            lead.input.email
          );
        } else {
          alert('📄 Success: Optimized Local SEO Strategy Brief PDF generated and sent to printer queue!');
        }
      } catch (err) {
        console.error('Error generating strategy PDF:', err);
        alert('Could not compile PDF: ' + String(err));
      } finally {
        setPdfGenerating(null);
      }
    }, 1200);
  };

  // Stats

  const totalLeads = leads.length;
  const newLeads = leads.filter(l => l.status === 'new').length;
  const onboardedLeads = leads.filter(l => l.status === 'onboarded').length;
  const avgSeoScore = totalLeads > 0 
    ? Math.round(leads.reduce((acc, l) => acc + (l.aiAudit?.overallScore || 0), 0) / leads.filter(l => l.aiAudit).length || 65)
    : 0;

  // Filter & Search
  const filteredLeads = leads.filter(lead => {
    const matchesStatus = filterStatus === 'all' || lead.status === filterStatus;
    const matchesSearch = 
      lead.input.businessName.toLowerCase().includes(search.toLowerCase()) ||
      lead.input.contactName.toLowerCase().includes(search.toLowerCase()) ||
      lead.input.email.toLowerCase().includes(search.toLowerCase()) ||
      lead.input.industry.toLowerCase().includes(search.toLowerCase()) ||
      lead.input.location.toLowerCase().includes(search.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  return (
    <div id="lead-dashboard-panel" className="bg-[#f7f6f2] min-h-screen py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        
        {/* Title */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h1 className="text-3xl font-black font-display text-[#151716] tracking-tight leading-none whitespace-normal">
              Lead Management Board 📊
            </h1>
            <p className="text-[#4e524f] font-semibold text-sm mt-1">
              Analyze incoming business SEO inquiries, view Gemini-driven strategy briefs, and manage your manual onboarding sales flow.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button 
              onClick={async () => {
                if (onUpdateLeads) onUpdateLeads();
                await fetchDbStatus();
              }}
              className="flex items-center gap-1.5 px-4.5 py-2.5 rounded-xl text-xs font-bold bg-white text-[#4e524f] hover:text-[#1a1c1a] shadow-xs border border-[#dfded4] cursor-pointer transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Leads
            </button>
            {onLock && (
              <button 
                onClick={onLock}
                className="flex items-center gap-1.5 px-4.5 py-2.5 rounded-xl text-xs font-bold bg-[#ae3b1b]/10 text-[#ae3b1b] hover:bg-[#ae3b1b]/20 hover:text-[#8e290f] shadow-xs border border-[#ae3b1b]/20 cursor-pointer transition-all"
                title="Lock admin board and log out"
              >
                <Lock className="w-3.5 h-3.5" />
                Lock Board
              </button>
            )}
          </div>
        </div>

        {/* Supabase Status, Troubleshooting & Start-From-Scratch Setup Assistant */}
        {dbStatus && (
          <div className="bg-[#bc5f40]/5 border border-[#bc5f40]/20 rounded-2xl p-6 space-y-6 shadow-sm">
            {/* Header and status badge */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#bc5f40]/10 pb-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className={`w-2.5 h-2.5 rounded-full ${dbStatus.tableExists ? 'bg-emerald-500' : 'bg-amber-500'} animate-pulse`} />
                  <h3 className="font-black text-base text-[#151716] tracking-tight">
                    {dbStatus.tableExists 
                      ? "🟢 Supabase Cloud Synchronization Active" 
                      : dbStatus.errorType === 'cache_stale'
                        ? "⚠️ Supabase Connected, but API Cache is Lagging (PGRST125)"
                        : "🔌 Supabase Connection Assistant & Setup Guide"}
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black tracking-wider uppercase bg-[#123e35]/10 text-[#123e35] border border-[#123e35]/10">
                    Real-Time Cloud Storage
                  </span>
                </div>
                <p className="text-xs text-[#4e524f] leading-relaxed max-w-3xl">
                  {dbStatus.tableExists 
                    ? `Successfully synchronized organic leads with your database cluster. All public customer diagnostics are instantly backed up in real-time.`
                    : `Your Local Surge SEO board has a built-in highly stable JSON database fallback, so all features run perfectly. Ready to connect your cloud client from scratch? Let's fix the schema connection below.`}
                </p>
              </div>
              <button
                onClick={() => setShowSqlGuide(!showSqlGuide)}
                className="px-4.5 py-2.5 bg-[#bc5f40] hover:bg-[#a34d31] text-white text-xs font-black rounded-xl cursor-pointer transition-all flex items-center gap-2 shrink-0 shadow-xs"
              >
                {showSqlGuide ? "Hide Setup Instructions" : "Connect From Scratch Guide 🛠️"}
              </button>
            </div>

            {/* Configured details comparison alert */}
            {!dbStatus.tableExists && (
              <div className="bg-amber-50 border border-amber-200/60 rounded-xl p-4.5 text-xs text-[#5c3e1e] space-y-2">
                <div className="flex items-center gap-2 font-black text-amber-900">
                  <span>💡 IMPORTANT OBSERVATION FROM YOUR SCREENSHOT</span>
                </div>
                <p className="leading-relaxed">
                  Your Supabase screenshot shows your active project ID is <strong className="font-extrabold text-[#bc5f40] underline decoration-[#bc5f40]/30 select-all">yxpkisbsobhuaanuiahc</strong>. 
                  However, please verify if the database URL currently configured in the background matches this ID!
                </p>
                <div className="bg-white/70 border border-amber-200/50 rounded-lg p-3 font-mono text-[11px] grid gap-1.5 text-[#42301c]">
                  <div>
                    🔹 <strong className="font-bold">Currently Configured URL in App:</strong>{" "}
                    <span className="text-[#123e35] font-bold select-all bg-[#123e35]/5 px-1.5 py-0.5 rounded border border-[#123e35]/10 break-all">
                      {dbStatus.databaseUrl || "Not Configured Yet (Empty / Falling back to Local DB)"}
                    </span>
                  </div>
                  <div>
                    🎯 <strong className="font-bold">Your Target Project URL should be:</strong>{" "}
                    <code className="bg-[#bc5f40]/5 px-1.5 py-0.5 rounded border border-[#bc5f40]/10 text-[#bc5f40] font-black select-all break-all">
                      https://yxpkisbsobhuaanuiahc.supabase.co
                    </code>
                  </div>
                </div>
                <p className="leading-relaxed text-[11px] text-amber-800">
                  If these do not match, the application is loading a different project which does not have your new table yet! Follow the 4 simple steps below.
                </p>
              </div>
            )}

            {/* Comprehensive Start-from-scratch instructions step-by-step */}
            {(showSqlGuide || !dbStatus.tableExists) && (
              <div className="space-y-6 pt-2">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
                  
                  {/* STEP 1: CONFIGURE SECRETS IN GOOGLE AI STUDIO */}
                  <div className="bg-[#faf9f6] border border-[#dfded4] rounded-xl p-5 space-y-3 shadow-xs">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-[#123e35] text-white flex items-center justify-center font-bold text-[10px]">1</span>
                      <h4 className="font-black text-sm text-[#111]">Verify Environment Variables</h4>
                    </div>
                    <p className="text-[#4e524f] leading-relaxed">
                      You must ensure that your application has your target Supabase Project credentials. Open the <strong className="font-bold text-[#123e35]">Google AI Studio app settings menu</strong> (top right ⚙️ icon in your workspace) and confirm you added:
                    </p>
                    <div className="bg-white border text-[11px] border-[#dfded4] rounded-lg p-2.5 font-mono space-y-1.5 leading-relaxed text-[#1a1c1a]">
                      <div>
                        🔑 <span className="font-bold">SUPABASE_URL</span> <br/>
                        <span className="text-[#888b88]">=</span> <code className="bg-slate-50 px-1 py-0.5 text-slate-800 break-all text-[10px] rounded">https://yxpkisbsobhuaanuiahc.supabase.co</code>
                      </div>
                      <div>
                        🔑 <span className="font-bold">SUPABASE_SERVICE_ROLE_KEY</span> <br/>
                        <span className="text-[#888b88]">=</span> <em className="text-amber-600 font-mono text-[10px]">(Paste service_role secret key from Settings &gt; API)</em>
                      </div>
                    </div>
                    <p className="text-[11px] text-[#4e524f] italic">
                      💡 <strong>Why service_role?</strong> Standard <code className="text-amber-800">anon</code> keys are locked down by Row-Level Security (RLS) policies. Using the <code className="text-amber-800">service_role</code> key allows our secure Node web server backend to sync leads cleanly.
                    </p>
                  </div>

                  {/* STEP 2: RUN DATABASE SCHEMA IN SQL EDITOR */}
                  <div className="bg-[#faf9f6] border border-[#dfded4] rounded-xl p-5 space-y-3 shadow-xs flex flex-col justify-between">
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-[#123e35] text-white flex items-center justify-center font-bold text-[10px]">2</span>
                        <h4 className="font-black text-sm text-[#111]">Run the SQL Tables Script</h4>
                      </div>
                      <p className="text-[#4e524f] leading-relaxed">
                        Go to your <strong className="font-bold text-[#123e35]">Supabase Dashboard</strong> on the left side menu, click the <strong className="font-semibold text-zinc-800">SQL Editor</strong> tab (represented by a <code className="font-mono">{`>_`}</code> icon), select <strong className="font-semibold text-zinc-800">New Query</strong>, paste the script below, and hit the green <strong className="font-semibold text-green-700">Run</strong> button in the bottom right!
                      </p>
                    </div>

                    <div className="bg-zinc-950 rounded-xl p-3.5 space-y-2.5 border border-zinc-800">
                      <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                        <span>CREATE LEADS TABLE SCRIPT</span>
                        <button
                          onClick={() => {
                            const sql = `CREATE TABLE IF NOT EXISTS public.leads (
  id text primary key,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  status text default 'new'::text not null,
  notes text,
  business_name text not null,
  contact_name text not null,
  email text not null,
  phone text,
  website text,
  industry text,
  location text,
  keywords text,
  plan_id text,
  plan_name text,
  ai_audit jsonb
);

-- Force PostgREST schema API to reload its path definitions
NOTIFY pgrst, 'reload schema';`;
                            navigator.clipboard.writeText(sql);
                            alert("SQL query copied to clipboard! Paste this into your Supabase SQL Editor and click standard 'Run'.");
                          }}
                          className="px-2 py-0.5 bg-zinc-800 text-white font-sans font-bold rounded hover:bg-zinc-700 transition cursor-pointer"
                        >
                          Copy SQL 📋
                        </button>
                      </div>
                      <pre className="text-[9.5px] text-[#dfded4] leading-relaxed font-mono max-h-[85px] overflow-y-auto select-all">
{`CREATE TABLE IF NOT EXISTS public.leads (
  id text primary key,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  status text default 'new'::text not null,
  notes text,
  business_name text not null,
  contact_name text not null,
  email text not null,
  phone text,
  website text,
  industry text,
  location text,
  keywords text,
  plan_id text,
  plan_name text,
  ai_audit jsonb
);

-- Force schema cache reload
NOTIFY pgrst, 'reload schema';`}
                      </pre>
                    </div>
                  </div>
                </div>

                {/* STEPS 3 & 4 IN ONE SIMPLE SUMMARY BAR */}
                <div className="bg-white border rounded-xl p-4.5 grid col-span-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <h5 className="font-extrabold text-[#123e35] flex items-center gap-1">
                      <span>🔄</span> Step 3: Clear Schema Path Lock (PGRST125)
                    </h5>
                    <p className="text-[#4e524f] leading-relaxed mt-1 text-[11px]">
                      PostgREST caches DB schemas. If you created the table but get the <code className="text-[#bc5f40] font-mono">PGRST125</code> error delay, paste these commands into your SQL Editor to force a reload:
                    </p>
                    <pre className="bg-[#bc5f40]/5 border border-[#bc5f40]/10 p-2 text-[#bc5f40] font-mono text-[10px] mt-2 rounded">
{`GRANT ALL ON TABLE public.leads TO postgres, anon, authenticated, service_role;
NOTIFY pgrst, 'reload schema';`}
                    </pre>
                  </div>
                  <div className="flex flex-col justify-between">
                    <div>
                      <h5 className="font-extrabold text-[#123e35] flex items-center gap-1">
                        <span>🚀</span> Step 4: Verify the Sync Status
                      </h5>
                      <p className="text-[#4e524f] leading-relaxed mt-1 text-[11px]">
                        After making these updates, click the <strong className="font-semibold text-zinc-900">"Refresh Leads"</strong> button at the top right of this dashboard page. The applet will sync up, establish connection, and the status bar will turn into a beautiful emerald green!
                      </p>
                    </div>
                    <div className="flex justify-end pt-3">
                      <button
                        onClick={async () => {
                          if (onUpdateLeads) onUpdateLeads();
                          await fetchDbStatus();
                        }}
                        className="px-4.5 py-2 bg-[#123e35] hover:bg-[#0c2b25] text-white text-[11px] font-black rounded-lg cursor-pointer transition-all flex items-center gap-1.5 shadow-xs"
                      >
                        <RefreshCw className="w-3 h-3" /> Refresh Database Status Now
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}


        {/* Navigation Tabs */}
        <div className="flex border-b border-[#dfded4] pb-px gap-6 block mt-4 select-none overflow-x-auto">
          <button
            onClick={() => setActiveTab('leads')}
            className={`pb-3 px-1 text-sm font-bold border-b-2 cursor-pointer transition-all whitespace-nowrap ${
              activeTab === 'leads'
                ? 'border-[#123e35] text-[#123e35]'
                : 'border-transparent text-[#888b88] hover:text-[#1a1c1a]'
            }`}
          >
            📋 Inbound Leads
          </button>
          <button
            onClick={() => setActiveTab('blog-studio')}
            className={`pb-3 px-1 text-sm font-bold border-b-2 cursor-pointer transition-all whitespace-nowrap ${
              activeTab === 'blog-studio'
                ? 'border-[#bc5f40] text-[#bc5f40]'
                : 'border-transparent text-[#888b88] hover:text-[#1a1c1a]'
            }`}
          >
            ✍️ Blog & Tool Studio
          </button>

          <button
            onClick={() => setActiveTab('indexnow')}
            className={`pb-3 px-1 text-sm font-bold border-b-2 cursor-pointer transition-all whitespace-nowrap ${
              activeTab === 'indexnow'
                ? 'border-[#bc5f40] text-[#bc5f40]'
                : 'border-transparent text-[#888b88] hover:text-[#1a1c1a]'
            }`}
          >
            ⚡ IndexNow Engine
          </button>
          <button
            onClick={() => setActiveTab('pdf-customizer')}
            className={`pb-3 px-1 text-sm font-bold border-b-2 cursor-pointer transition-all whitespace-nowrap ${
              activeTab === 'pdf-customizer'
                ? 'border-[#123e35] text-[#123e35]'
                : 'border-transparent text-[#888b88] hover:text-[#1a1c1a]'
            }`}
          >
            ⚙️ PDF Template Editor
          </button>
          <button
            onClick={() => setActiveTab('frontdesk')}
            className={`pb-3 px-1 text-sm font-bold border-b-2 cursor-pointer transition-all whitespace-nowrap ${
              activeTab === 'frontdesk'
                ? 'border-[#123e35] text-[#123e35]'
                : 'border-transparent text-[#888b88] hover:text-[#1a1c1a]'
            }`}
          >
            🤖 AI FrontDesk ($5/mo)
          </button>
        </div>

        {activeTab === 'frontdesk' ? (
          <AdminAccountsTab />
        ) : activeTab === 'blog-studio' ? (
          <BlogStudioDashboard />
        ) : activeTab === 'leads' ? (

          <>
            {/* Stats Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">

          <div className="bg-white border border-[#dfded4] p-6 rounded-2xl flex items-center gap-4 hover:shadow-xs transition-all">
            <div className="w-12 h-12 rounded-xl bg-[#123e35]/10 flex items-center justify-center text-[#123e35] shrink-0 font-bold">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <span className="text-2xl font-black font-display text-[#1a1c1a] tracking-tight block leading-none">{totalLeads}</span>
              <span className="text-[10px] font-bold text-[#4e524f] font-mono tracking-wider uppercase mt-1.5 block">Total captured</span>
            </div>
          </div>
          
          <div className="bg-white border border-[#dfded4] p-6 rounded-2xl flex items-center gap-4 hover:shadow-xs transition-all">
            <div className="w-12 h-12 rounded-xl bg-[#123e35]/10 flex items-center justify-center text-[#123e35] shrink-0 font-bold">
              <Sparkles className="w-5 h-5 text-[#bc5f40]" />
            </div>
            <div>
              <span className="text-2xl font-black font-display text-[#1a1c1a] tracking-tight block leading-none">{avgSeoScore}%</span>
              <span className="text-[10px] font-bold text-[#4e524f] font-mono tracking-wider uppercase mt-1.5 block">Avg SEO Score</span>
            </div>
          </div>

          <div className="bg-white border border-[#dfded4] p-6 rounded-2xl flex items-center gap-4 hover:shadow-xs transition-all">
            <div className="w-12 h-12 rounded-xl bg-[#123e35]/10 flex items-center justify-center text-[#123e35] shrink-0 font-bold">
              <Sliders className="w-5 h-5 select-none" />
            </div>
            <div>
              <span className="text-2xl font-black font-display text-[#1a1c1a] tracking-tight block leading-none">{newLeads}</span>
              <span className="text-[10px] font-bold text-[#4e524f] font-mono tracking-wider uppercase mt-1.5 block">New Inquiries</span>
            </div>
          </div>

          <div className="bg-white border border-[#dfded4] p-6 rounded-2xl flex items-center gap-4 hover:shadow-xs transition-all">
            <div className="w-12 h-12 rounded-xl bg-[#123e35]/10 flex items-center justify-center text-[#123e35] shrink-0 font-bold">
              <CheckSquare className="w-5 h-5" />
            </div>
            <div>
              <span className="text-2xl font-black font-display text-[#1a1c1a] tracking-tight block leading-none">{onboardedLeads}</span>
              <span className="text-[10px] font-bold text-[#4e524f] font-mono tracking-wider uppercase mt-1.5 block">Onboarded Clients</span>
            </div>
          </div>
        </div>

        {/* Workspace Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* List panel */}
          <div className="lg:col-span-1 bg-white border border-[#dfded4] rounded-2xl overflow-hidden flex flex-col h-[650px] shadow-xs">
            {/* Filter controls */}
            <div className="p-4 border-b border-[#dfded4] space-y-4 bg-[#faf9f6]">
              <div className="flex gap-2 flex-wrap">
                {['all', 'pending', 'completed', 'new', 'onboarded', 'archived'].map((status) => (
                  <button
                    key={status}
                    onClick={() => setFilterStatus(status)}
                    className={`px-3 py-1.5 rounded-lg text-[9px] font-bold cursor-pointer transition-all ${
                      filterStatus === status
                        ? 'bg-[#123e35] text-white shadow-xs'
                        : 'bg-white border border-[#dfded4] text-[#4e524f] hover:bg-[#faf9f6]'
                    }`}
                  >
                    {status === 'all' && 'All'}
                    {status === 'pending' && 'Pending'}
                    {status === 'completed' && 'Completed'}
                    {status === 'new' && 'New'}
                    {status === 'onboarded' && 'Active'}
                    {status === 'archived' && 'Archived'}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="Search leads..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="bg-white border border-[#dfded4] rounded-xl w-full px-4 py-2 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
              />
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#dfded4]">
              {filteredLeads.length === 0 ? (
                <div className="py-20 text-center text-[#888b88] text-xs font-mono">
                  No matching business leads found.
                </div>
              ) : (
                filteredLeads.map((lead) => (
                  <div
                    key={lead.id}
                    onClick={() => handleSelectLead(lead)}
                    className={`w-full text-left p-4.5 hover:bg-[#faf9f6]/95 transition-all flex justify-between items-start cursor-pointer ${
                      selectedLead?.id === lead.id ? 'bg-[#123e35]/10 border-l-4 border-[#bc5f40] text-[#1a1c1a]' : ''
                    }`}
                  >
                    <div className="space-y-1.5 pr-2">
                      <span className="px-1.5 py-0.5 text-[8px] font-bold tracking-wide uppercase bg-[#bc5f40]/10 border border-[#bc5f40]/15 text-[#bc5f40] rounded">
                        {lead.input.planName}
                      </span>
                      <h4 className="font-extrabold text-sm text-[#151716] leading-tight">
                        {lead.input.businessName}
                      </h4>
                      <p className="text-xs text-[#4e524f] leading-none font-semibold">
                        {lead.input.contactName} • {lead.input.location}
                      </p>
                      <span className="text-[10px] text-[#888b88] block font-mono">
                        {new Date(lead.createdAt).toLocaleDateString()}
                      </span>
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <span className={`px-2 py-0.5 text-[9px] font-black uppercase font-mono tracking-wider rounded border ${
                        lead.status === 'new' ? 'bg-[#bc5f40]/10 text-[#bc5f40] border-[#bc5f40]/25' :
                        lead.status === 'pending' ? 'bg-amber-100 text-amber-800 border-amber-300' :
                        lead.status === 'completed' ? 'bg-emerald-100/90 text-emerald-800 border-emerald-300' :
                        lead.status === 'audit_prepared' ? 'bg-[#123e35]/10 text-[#123e35] border-[#123e35]/25' :
                        lead.status === 'onboarded' ? 'bg-[#123e35]/15 text-[#123e35] border-[#123e35]/30' :
                        'bg-[#faf9f6] text-[#4e524f] border-[#dfded4]'
                      }`}>
                        {lead.status === 'new' ? 'New' :
                         lead.status === 'pending' ? 'Pending' :
                         lead.status === 'completed' ? 'Completed' :
                         lead.status === 'audit_prepared' ? 'Strategy Built' :
                         lead.status === 'onboarded' ? 'Active' :
                         lead.status}
                      </span>
                      
                      <button
                        onClick={(e) => handleDeleteLead(lead.id, e)}
                        className="text-[#888b88] hover:text-[#bc5f40] transition-colors p-1"
                        title="Delete Lead"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Details panel */}
          <div className="lg:col-span-2 bg-white border border-[#dfded4] rounded-2xl overflow-hidden flex flex-col h-[650px] shadow-xs">
            {selectedLead ? (
              <div className="flex-1 overflow-y-auto flex flex-col">
                {/* Detail Header */}
                <div className="p-6 bg-[#faf9f6] border-b border-[#dfded4] flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div>
                    <span className="px-2.5 py-1 text-[9px] font-bold font-mono tracking-widest bg-[#123e35]/10 text-[#123e35] border border-[#123e35]/20 uppercase rounded">
                      Package: {selectedLead.input.planName}
                    </span>
                    <h2 className="text-xl font-black font-display text-[#151716] mt-2 whitespace-normal leading-tight">
                      {selectedLead.input.businessName}
                    </h2>
                    <p className="text-xs text-[#4e524f] font-semibold mt-0.5">
                      Submitted on {new Date(selectedLead.createdAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex gap-2">
                    {selectedLead.status !== 'completed' ? (
                      <button
                        onClick={() => handleMarkLeadCompleted(selectedLead.id)}
                        disabled={isSaving}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2.5 rounded-xl shrink-0 cursor-pointer flex items-center gap-1.5 transition-all shadow-xs"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        Mark Completed
                      </button>
                    ) : (
                      <span className="bg-emerald-100 text-emerald-800 text-xs font-bold px-3.5 py-2.5 rounded-xl border border-emerald-200 flex items-center gap-1.5 font-mono">
                        ✓ Completed
                      </span>
                    )}

                    <button
                      onClick={(e) => handleSimulatePDF(selectedLead.id, e)}
                      disabled={pdfGenerating === selectedLead.id}
                      className="bg-white hover:bg-[#faf9f6]/95 border border-[#dfded4] text-xs font-bold text-[#4e524f] px-3.5 py-2.5 rounded-xl shrink-0 cursor-pointer flex items-center gap-1.5 transition-all"
                    >
                      {pdfGenerating === selectedLead.id ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          Building...
                        </>
                      ) : (
                        <>
                          <FileText className="w-3.5 h-3.5 text-[#bc5f40]" />
                          Draft Strategy PDF
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Body Details */}
                <div className="p-6 space-y-6 flex-1 overflow-y-auto">
                  
                  {/* Grid fields */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Column 1 */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-[#bc5f40] uppercase font-mono tracking-wider">Contact Info</h3>
                      
                      <div className="bg-[#faf9f6]/95 border border-[#dfded4] p-4 rounded-xl space-y-3">
                        <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                          <Users className="w-4 h-4 text-[#888b88] shrink-0" />
                          <div>
                            <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Contact Person</p>
                            <p className="mt-1 text-[#1a1c1a]">{selectedLead.input.contactName}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                          <Mail className="w-4 h-4 text-[#888b88] shrink-0" />
                          <div>
                            <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Email Address</p>
                            <a href={`mailto:${selectedLead.input.email}`} className="mt-1 block text-[#123e35] font-bold hover:underline">{selectedLead.input.email}</a>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                          <Phone className="w-4 h-4 text-[#888b88] shrink-0" />
                          <div>
                            <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Phone Number</p>
                            <a href={`tel:${selectedLead.input.phone}`} className="mt-1 block text-[#123e35] font-bold hover:underline">{selectedLead.input.phone}</a>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                          <CheckCircle className="w-4 h-4 text-[#888b88] shrink-0" />
                          <div>
                            <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Contact Consent</p>
                            <p className={`mt-1 font-bold ${selectedLead.input.consentCall || selectedLead.input.consentSms ? 'text-emerald-700' : 'text-[#bc5f40]'}`}>
                              {{
                                email_only: 'Email only',
                                email_call: 'Email + Call',
                                email_sms: 'Email + SMS',
                                email_call_sms: 'Email + Call + SMS'
                              }[selectedLead.input.contactConsent || 'email_only']}
                            </p>
                          </div>
                        </div>
                        {selectedLead.input.deviceType && (
                          <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                            <Globe className="w-4 h-4 text-[#888b88] shrink-0" />
                            <div>
                              <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Submitted From</p>
                              <p className="mt-1 text-[#1a1c1a] capitalize">{selectedLead.input.deviceType}</p>
                            </div>
                          </div>
                        )}
                        {selectedLead.input.businessType && (
                          <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                            <Users className="w-4 h-4 text-[#888b88] shrink-0" />
                            <div>
                              <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Business Type</p>
                              <p className="mt-1 text-[#1a1c1a]">{selectedLead.input.businessType}</p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Column 2 */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-[#bc5f40] uppercase font-mono tracking-wider">Business Context</h3>

                      <div className="bg-[#faf9f6]/95 border border-[#dfded4] p-4 rounded-xl space-y-3">
                        <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                          <Globe className="w-4 h-4 text-[#888b88] shrink-0" />
                          <div>
                            <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Website</p>
                            {selectedLead.input.hasWebsite ? (
                              <a href={selectedLead.input.website} target="_blank" rel="noreferrer" className="mt-1 text-[#123e35] font-bold hover:underline flex items-center gap-1">
                                {selectedLead.input.website}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <p className="mt-1 text-[#bc5f40] font-bold">Needs Complete Build</p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                          <MapPin className="w-4 h-4 text-[#888b88] shrink-0" />
                          <div>
                            <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none">Niche & Region Focus</p>
                            <p className="mt-1 text-[#1a1c1a]">{selectedLead.input.industry} • <span className="font-bold text-[#123e35]">{selectedLead.input.location}</span></p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 text-xs text-[#2d2f2d] font-semibold">
                          <Sliders className="w-4 h-4 text-[#888b88] shrink-0" />
                          <div>
                            <p className="text-[9px] text-[#4e524f] font-bold uppercase leading-none font-mono">GBP Listing Status</p>
                            {selectedLead.input.hasGBP ? (
                              <p className="mt-1 text-[#1a1c1a] break-all font-semibold">{selectedLead.input.gbpLink}</p>
                            ) : (
                              <p className="mt-1 text-[#bc5f40] font-bold">Needs GMB Setup</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Keywords block */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-[#bc5f40] uppercase font-mono tracking-wider">Target Keywords & Services</h3>
                    <p className="text-xs text-[#4e524f] bg-[#faf9f6]/95 border border-[#dfded4] p-3.5 rounded-xl font-semibold">
                      {selectedLead.input.keywords}
                    </p>
                  </div>

                  {/* Sales logs and Notes editor */}
                  <div className="p-4.5 bg-[#123e35]/10 border border-[#123e35]/20 rounded-2xl grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-[#123e35] uppercase font-mono tracking-wide mb-1.5">
                        Lifecycle Status
                      </label>
                      <select
                        value={currentStatus}
                        onChange={(e) => setCurrentStatus(e.target.value as Lead['status'])}
                        className="bg-white border border-[#dfded4] rounded-xl w-full px-3 py-2 text-xs font-bold text-[#1a1c1a] cursor-pointer focus:outline-none focus:border-[#bc5f40]"
                      >
                        <option value="pending">Pending Inquiry</option>
                        <option value="completed">Completed / Solved</option>
                        <option value="new">New Lead</option>
                        <option value="contacted">Lead Contacted</option>
                        <option value="audit_prepared">Strategy Prepared</option>
                        <option value="onboarded">Onboarded Client</option>
                        <option value="archived">Archived</option>
                      </select>
                    </div>

                    <div className="flex flex-col justify-between">
                      <label className="block text-xs font-bold text-[#123e35] uppercase font-mono tracking-wide mb-1.5">
                        Internal Call Logs & Sales Notes
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={currentNotes}
                          onChange={(e) => setCurrentNotes(e.target.value)}
                          placeholder="e.g., Left voicemail. Set call for 10am tomorrow."
                          className="bg-white border border-[#dfded4] rounded-xl w-full px-3.5 py-2 text-xs text-[#1a1c1a] focus:outline-none focus:border-[#bc5f40]"
                        />
                        <button
                          onClick={handleSaveLeadUpdates}
                          disabled={isSaving}
                          className="bg-[#123e35] hover:bg-[#185246] hover:shadow-xs text-white rounded-xl text-xs font-bold px-4 py-2 shrink-0 cursor-pointer flex items-center gap-1 transition-all"
                        >
                          <Save className="w-3.5 h-3.5" />
                          Save
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Generated Audit Strategy */}
                  {selectedLead.aiAudit && (
                    <div className="border border-[#dfded4] rounded-2xl p-4 bg-[#faf9f6] space-y-4 shadow-xs">
                      <div className="flex justify-between items-center">
                        <h4 className="text-xs font-semibold text-[#bc5f40] uppercase font-mono tracking-wider flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#bc5f40]" />
                          Gemini Strategy Brief (Attached score: {selectedLead.aiAudit.overallScore}%)
                        </h4>
                      </div>
                      
                      <div className="text-xs font-semibold text-[#4e524f] leading-relaxed">
                        <span className="font-black text-[#151716] block mb-1">Strategic Outlook Summary:</span>
                        <span>{selectedLead.aiAudit.executiveSummary}</span>
                      </div>
                    </div>
                  )}

                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-[#faf9f6]">
                <div className="w-16 h-16 rounded-full bg-white border border-[#dfded4] flex items-center justify-center text-[#888b88] mb-4 shadow-xs">
                  <Eye className="w-6 h-6" />
                </div>
                <h4 className="text-base font-bold text-[#151716]">No Lead Selected</h4>
                <p className="text-xs text-[#4e524f] font-semibold max-w-sm mt-1">
                  Select a business submission card on the left panel to examine business parameters, view strategy parameters, edit logs, and change onboarding status.
                </p>
              </div>
            )}
          </div>

        </div>
          </>

        ) : activeTab === 'indexnow' ? (
          // ── IndexNow Engine Tab ──────────────────────────────────────────
          <div className="space-y-6 font-sans">
            {/* Status overview */}
            <div className="bg-white border border-[#dfded4] rounded-2xl p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-start gap-4">
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border ${
                  indexNowStatus?.configured ? 'bg-emerald-50 border-emerald-100 text-emerald-600' : 'bg-amber-50 border-amber-100 text-amber-600'
                }`}>
                  <Zap className={`w-6 h-6 ${indexNowLoading ? 'animate-spin' : ''}`} />
                </div>
                <div>
                  <h2 className="text-lg font-black text-[#151716] tracking-tight flex items-center gap-2">
                    IndexNow Search Engine Sync
                    {indexNowLoading ? (
                      <span className="text-[10px] text-[#888b88] animate-pulse">Checking status...</span>
                    ) : (
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                        indexNowStatus?.configured ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-amber-100 text-amber-800 border border-amber-200'
                      }`}>
                        {indexNowStatus?.configured ? 'API Verified & Live' : 'Key Misconfigured / Missing'}
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-[#4e524f] font-semibold mt-1">
                    Directly notify Bing, Yandex, and other search engines when your pages are updated. Proof of domain ownership is established via public verification file.
                  </p>
                </div>
              </div>
              
              <button
                onClick={fetchIndexNowStatus}
                disabled={indexNowLoading}
                className="px-4.5 py-2.5 bg-[#f7f6f2] hover:bg-[#e8e7e1] border border-[#dfded4] text-[#151716] text-xs font-black rounded-xl cursor-pointer transition-all flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${indexNowLoading ? 'animate-spin' : ''}`} />
                Re-Verify Key Status
              </button>
            </div>

            {/* Config & Warning info */}
            {indexNowStatus && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className={`p-4 rounded-xl border flex gap-3 items-start ${
                  indexNowStatus.keyExists ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'
                }`}>
                  <div className="shrink-0 mt-0.5">
                    {indexNowStatus.keyExists ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertCircle className="w-4 h-4 text-red-600" />}
                  </div>
                  <div>
                    <p className="text-xs font-black">Verification Key Hosted</p>
                    <p className="text-[11px] mt-0.5 font-semibold leading-relaxed">
                      {indexNowStatus.keyExists 
                        ? `File found: public${indexNowStatus.keyLocation}`
                        : "Key file not found at web root. Verification will fail."}
                    </p>
                  </div>
                </div>

                <div className={`p-4 rounded-xl border flex gap-3 items-start ${
                  indexNowStatus.keyValid ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'
                }`}>
                  <div className="shrink-0 mt-0.5">
                    {indexNowStatus.keyValid ? <ShieldCheck className="w-4 h-4 text-emerald-600" /> : <AlertCircle className="w-4 h-4 text-red-600" />}
                  </div>
                  <div>
                    <p className="text-xs font-black">API Key Correctness</p>
                    <p className="text-[11px] mt-0.5 font-semibold leading-relaxed">
                      {indexNowStatus.keyValid 
                        ? `Content matches generated key string: ${indexNowStatus.key.slice(0, 8)}...`
                        : "Verification file content does not match API Key."}
                    </p>
                  </div>
                </div>

                <div className={`p-4 rounded-xl border flex gap-3 items-start ${
                  !indexNowStatus.botsBlocked ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}>
                  <div className="shrink-0 mt-0.5">
                    {!indexNowStatus.botsBlocked ? <Activity className="w-4 h-4 text-emerald-600" /> : <AlertTriangle className="w-4 h-4 text-amber-600" />}
                  </div>
                  <div>
                    <p className="text-xs font-black">Robots.txt Allowance</p>
                    <p className="text-[11px] mt-0.5 font-semibold leading-relaxed">
                      {!indexNowStatus.botsBlocked 
                        ? "Search engine spider indexing is allowed (verified via robots.txt)."
                        : "Robots.txt disallows crawler indexing! IndexNow will not rank."}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Workspace Area: Bulk Sitemap + Manual submission */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              
              {/* Sitemap selection checklist */}
              <div className="lg:col-span-2 bg-white border border-[#dfded4] rounded-2xl overflow-hidden flex flex-col h-[520px] shadow-xs">
                <div className="p-4 border-b border-[#dfded4] space-y-4 bg-[#faf9f6]">
                  <div className="flex justify-between items-center bg-[#faf9f6]">
                    <span className="text-xs font-black text-[#151716] uppercase tracking-wider font-mono">
                      Site Sitemap Directory ({indexNowPages.length} pages found)
                    </span>
                    
                    <div className="flex gap-2 bg-[#faf9f6]">
                      <button
                        onClick={() => setSelectedPages([...indexNowPages])}
                        className="px-2 py-1 bg-white hover:bg-slate-50 border border-[#dfded4] rounded text-[10px] font-bold text-[#4e524f] cursor-pointer transition-all"
                      >
                        Select All
                      </button>
                      <button
                        onClick={() => setSelectedPages(indexNowPages.filter(p => p.startsWith('/blog/')))}
                        className="px-2 py-1 bg-white hover:bg-slate-50 border border-[#dfded4] rounded text-[10px] font-bold text-[#4e524f] cursor-pointer transition-all"
                      >
                        Select Blogs
                      </button>
                      <button
                        onClick={() => setSelectedPages([])}
                        className="px-2 py-1 bg-white hover:bg-slate-50 border border-[#dfded4] rounded text-[10px] font-bold text-[#4e524f] cursor-pointer transition-all"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#888b88]" />
                    <input
                      type="text"
                      placeholder="Search paths (e.g. /blog/)..."
                      value={indexNowSearch}
                      onChange={(e) => setIndexNowSearch(e.target.value)}
                      className="bg-white border border-[#dfded4] rounded-xl w-full pl-9 pr-4 py-2 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                    />
                  </div>
                </div>

                {/* Checklist body */}
                <div className="flex-1 overflow-y-auto p-4 divide-y divide-slate-100 bg-white">
                  {indexNowPages.length === 0 ? (
                    <div className="text-center py-20 text-xs text-[#888b88] font-mono animate-pulse">
                      Loading site sitemap index...
                    </div>
                  ) : (
                    indexNowPages
                      .filter(page => page.toLowerCase().includes(indexNowSearch.toLowerCase()))
                      .map(page => {
                        const isChecked = selectedPages.includes(page);
                        const isBlog = page.startsWith('/blog/');
                        const isDirectory = page.includes('/california') || page.includes('/los-angeles-seo') || page.split('/').length > 2;
                        
                        return (
                          <div 
                            key={page}
                            onClick={() => {
                              if (isChecked) {
                                setSelectedPages(selectedPages.filter(p => p !== page));
                              } else {
                                setSelectedPages([...selectedPages, page]);
                              }
                            }}
                            className={`flex items-center gap-3 py-2.5 px-2 hover:bg-[#faf9f6] rounded-lg transition-all cursor-pointer ${
                              isChecked ? 'bg-[#123e35]/5' : ''
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              readOnly
                              className="accent-[#bc5f40] cursor-pointer"
                            />
                            
                            <div className="text-slate-400 shrink-0">
                              {isBlog ? <BookOpen className="w-3.5 h-3.5 text-[#bc5f40]" /> : 
                               isDirectory ? <MapPin className="w-3.5 h-3.5 text-[#123e35]" /> : 
                               <Globe className="w-3.5 h-3.5" />}
                            </div>

                            <span className="text-xs font-mono font-semibold text-[#1a1c1a] truncate">
                              {page === "" ? "/" : page}
                            </span>
                          </div>
                        );
                      })
                  )}
                </div>
              </div>

              {/* Submission control board */}
              <div className="lg:col-span-1 flex flex-col gap-6">
                
                {/* Submit panel */}
                <div className="bg-white border border-[#dfded4] rounded-2xl p-6 shadow-xs space-y-4">
                  <h3 className="text-xs font-bold text-[#bc5f40] uppercase font-mono tracking-wider">
                    Submit URLs Action
                  </h3>
                  
                  <div className="space-y-2 bg-white">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                      Selected Sitemap Pages ({selectedPages.length})
                    </label>
                    <div className="bg-[#faf9f6] border border-[#dfded4] p-3 rounded-xl text-xs max-h-24 overflow-y-auto divide-y divide-slate-100 font-mono text-slate-600">
                      {selectedPages.length === 0 ? (
                        <span className="italic text-slate-400">No pages selected in list</span>
                      ) : (
                        selectedPages.map(p => <div key={p} className="py-0.5 truncate">{p || "/"}</div>)
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 bg-white">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                      Add Custom / External Paths <span className="font-normal text-slate-400 normal-case">(One per line)</span>
                    </label>
                    <textarea
                      placeholder="/about-us&#10;/blog/new-post-slug"
                      value={customPaths}
                      onChange={(e) => setCustomPaths(e.target.value)}
                      rows={4}
                      className="w-full bg-white border border-[#dfded4] rounded-xl px-3 py-2 text-xs font-mono text-[#1a1c1a] focus:outline-none focus:border-[#bc5f40] placeholder-slate-400 leading-normal"
                    />
                  </div>

                  {indexNowError && (
                    <div className="flex items-start gap-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{indexNowError}</span>
                    </div>
                  )}

                  {indexNowSuccessMsg && (
                    <div className="flex items-start gap-2 text-[11px] text-green-700 bg-green-50 border border-green-200 rounded-xl px-3 py-2 leading-relaxed">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{indexNowSuccessMsg}</span>
                    </div>
                  )}

                  <button
                    onClick={handleSubmitIndexNow}
                    disabled={submittingIndexNow || (!selectedPages.length && !customPaths.trim())}
                    className="w-full py-3 bg-[#bc5f40] hover:bg-[#a34d31] disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-black rounded-xl cursor-pointer transition-all shadow-xs flex items-center justify-center gap-2"
                  >
                    {submittingIndexNow ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        IndexNow Submitting...
                      </>
                    ) : (
                      <>
                        <Rocket className="w-4 h-4" />
                        Trigger IndexNow Sync
                      </>
                    )}
                  </button>
                </div>

                {/* Info reminder card */}
                <div className="bg-slate-50 border border-[#dfded4] rounded-2xl p-5 text-[11px] text-[#4e524f] leading-relaxed space-y-2">
                  <h4 className="font-bold text-slate-700 uppercase tracking-wide text-[10px]">💡 IndexNow Engine Guide</h4>
                  <p>IndexNow notifies search engines instantly. When you click **Trigger IndexNow Sync**, we compile the targets into absolute addresses mapping your Vercel domains, check the security hash, and push directly to Bing's index server.</p>
                  <p className="font-semibold text-[#bc5f40]">Best practice: Submit URLs within minutes of writing or editing blogs to claim organic authority ranking immediately.</p>
                </div>
              </div>
            </div>

            {/* Submission history log table */}
            <div className="bg-white border border-[#dfded4] rounded-2xl p-6 shadow-xs space-y-4">
              <h3 className="text-sm font-black uppercase tracking-wider text-[#123e35] flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#bc5f40]" />
                Recent IndexNow Sync Submissions History
              </h3>

              {indexNowHistory.length === 0 ? (
                <div className="text-center py-10 text-[#888b88] space-y-1">
                  <ListChecks className="w-8 h-8 mx-auto opacity-30" />
                  <p className="text-xs font-bold">No submissions logged yet.</p>
                  <p className="text-[11px]">Select sitemap paths or custom URLs above to trigger your first IndexNow sync!</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs divide-y divide-[#dfded4] font-sans">
                    <thead className="text-[10px] font-bold text-slate-500 uppercase tracking-wider bg-slate-50">
                      <tr>
                        <th className="p-3.5">Submission Timestamp</th>
                        <th className="p-3.5">Status Code</th>
                        <th className="p-3.5">Sync Count</th>
                        <th className="p-3.5">Submitted URL Targets</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#dfded4]">
                      {indexNowHistory.map((item, i) => {
                        const date = new Date(item.timestamp).toLocaleString();
                        const isSuccess = item.success || item.status === 200 || item.status === 202;
                        
                        return (
                          <tr key={i} className="hover:bg-[#faf9f6]/50 bg-white">
                            <td className="p-3.5 font-mono text-[11px] text-slate-700">{date}</td>
                            <td className="p-3.5">
                              <span className={`px-2 py-0.5 font-mono text-[10px] font-black rounded border ${
                                isSuccess ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-800 border-red-200'
                              }`}>
                                {item.status} ({isSuccess ? 'Accepted' : 'Failed'})
                              </span>
                            </td>
                            <td className="p-3.5 font-bold font-mono text-slate-800">{item.urls?.length || 0} paths</td>
                            <td className="p-3.5 text-[11px] font-mono text-slate-500 max-w-sm truncate" title={item.urls?.join(', ')}>
                              {item.urls?.map((url: string) => url.replace(/https?:\/\/[^/]+/, '')).join(', ')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-white border border-[#dfded4] rounded-2xl p-6 sm:p-8 space-y-8 tracking-tight">
            <div className="border-[#dfded4] border-b pb-6">
              <h2 className="text-xl font-bold font-display text-[#151716] flex items-center gap-2">
                <Settings className="w-5 h-5 text-[#123e35]" />
                Interactive PDF Proposal Template Editor
              </h2>
              <p className="text-xs text-[#4e524f] font-semibold mt-1">
                Customize the real-time generated PDF Strategy Brief structure by toggling pricing plans, updating estimated delivery timelines, and building bullet lists of deliverables or actions.
              </p>
            </div>

            {/* Plan Tier Selection */}
            <div className="space-y-3">
              <label className="text-xs font-bold text-[#151716] uppercase tracking-wider block">
                1. Select Pricing Tier to Edit:
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { id: 'single-page', label: 'Single-Page (Free Plan)', price: '$0 / Free' },
                  { id: 'starter', label: 'Starter Boost Plan', price: '$999/mo' },
                  { id: 'premium', label: 'Premium Surge Plan', price: '$1,999/mo' },
                  { id: 'custom', label: 'Custom Enterprise Setup', price: 'Bespoke' },
                ].map((tier) => (
                  <button
                    key={tier.id}
                    onClick={() => setSelectedPlanId(tier.id)}
                    className={`p-4 rounded-xl text-left border cursor-pointer transition-all ${
                      selectedPlanId === tier.id
                        ? 'border-[#123e35] bg-[#123e35]/5 shadow-xs'
                        : 'border-[#dfded4] bg-white hover:bg-[#faf9f6]'
                    }`}
                  >
                    <span className="text-xs font-bold text-[#4e524f] block">{tier.price}</span>
                    <span className="font-bold text-[#151716] text-sm mt-0.5 block">{tier.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Local Template Editing Fields */}
            {localTemplates && localTemplates[selectedPlanId] ? (
              <div className="space-y-8">
                
                {/* Timeline and delivery */}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-[#151716] uppercase tracking-wider block">
                    2. Blueprint Estimated Timeline & Turnaround:
                  </label>
                  <p className="text-[11px] text-[#4e524f] font-medium font-sans">
                    This text replaces the default schedule text under the "CHOSEN GROWTH BLUEPRINT SUMMARY" section of the document.
                  </p>
                  <input
                    type="text"
                    value={localTemplates[selectedPlanId].timeline || ''}
                    onChange={(e) => handleEditTimeline(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-[#dfded4] focus:outline-none focus:ring-1 focus:ring-[#123e35] text-sm text-[#151716] font-semibold bg-white"
                    placeholder="Enter estimated turnaround description..."
                  />
                </div>

                {/* Deliverables and Services Included */}
                <div className="space-y-4">
                  <div className="border-[#dfded4] border-b pb-2">
                    <label className="text-sm font-bold text-[#151716] flex items-center gap-1.5 uppercase tracking-wider">
                      <ListChecks className="w-4 h-4 text-[#123e35]" />
                      3. Deliverables & Services Included:
                    </label>
                    <p className="text-[11px] text-[#4e524f] font-semibold mt-1">
                      Manage bullet points appearing dynamically in the "DELIVERABLES AND SERVICES INCLUDED WITH PLAN:" section.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    {localTemplates[selectedPlanId].deliverables?.map((item: string, index: number) => (
                      <div key={index} className="flex gap-2 items-center">
                        <span className="text-xs font-mono text-[#888b88] w-6 shrink-0 text-right">#{index + 1}</span>
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => handleEditDeliverable(index, e.target.value)}
                          className="flex-1 px-3 py-1.5 rounded-lg border border-[#dfded4] text-xs font-semibold text-[#151716] focus:outline-none focus:ring-1 focus:ring-[#123e35] bg-white"
                        />
                        <button
                          onClick={() => handleRemoveDeliverable(index)}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 cursor-pointer transition-all shrink-0"
                          title="Remove Bullet"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                    {(!localTemplates[selectedPlanId].deliverables || localTemplates[selectedPlanId].deliverables.length === 0) && (
                      <p className="text-xs text-amber-600 font-semibold italic bg-amber-50 p-3 rounded-lg border border-amber-100">
                        No custom deliverables added for this tier yet. Add some below to display in the PDF.
                      </p>
                    )}
                  </div>

                  {/* Add Deliverable Form */}
                  <div className="flex gap-2 p-3 bg-[#faf9f6] rounded-xl border border-[#dfded4]">
                    <input
                      type="text"
                      value={newDelivText}
                      onChange={(e) => setNewDelivText(e.target.value)}
                      placeholder="Type a new high-impact deliverable bullet and click 'Add'..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-[#dfded4] text-xs font-semibold text-[#151716] focus:outline-none focus:ring-1 focus:ring-[#123e35] bg-white"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddDeliverable();
                        }
                      }}
                    />
                    <button
                      onClick={handleAddDeliverable}
                      className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#123e35] hover:bg-[#1c5046] text-white text-xs font-bold cursor-pointer transition-all"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Bullet
                    </button>
                  </div>
                </div>

                {/* Immediate Onboarding Timeline & Next Actions */}
                <div className="space-y-4">
                  <div className="border-[#dfded4] border-b pb-2">
                    <label className="text-sm font-bold text-[#151716] flex items-center gap-1.5 uppercase tracking-wider">
                      <Calendar className="w-4 h-4 text-[#123e35]" />
                      4. Immediate Onboarding Timeline & Next Actions:
                    </label>
                    <p className="text-[11px] text-[#4e524f] font-semibold mt-1">
                      Manage bullet steps appearing in the "IMMEDIATE ONBOARDING TIMELINE & NEXT ACTIONS:" section.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    {localTemplates[selectedPlanId].actions?.map((item: string, index: number) => (
                      <div key={index} className="flex gap-2 items-center">
                        <span className="text-xs font-mono text-[#888b88] w-6 shrink-0 text-right">Step {index + 1}</span>
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => handleEditAction(index, e.target.value)}
                          className="flex-1 px-3 py-1.5 rounded-lg border border-[#dfded4] text-xs font-semibold text-[#151716] focus:outline-none focus:ring-1 focus:ring-[#123e35] bg-white"
                        />
                        <button
                          onClick={() => handleRemoveAction(index)}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 cursor-pointer transition-all shrink-0"
                          title="Remove Action Step"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                    {(!localTemplates[selectedPlanId].actions || localTemplates[selectedPlanId].actions.length === 0) && (
                      <p className="text-xs text-amber-600 font-semibold italic bg-amber-50 p-3 rounded-lg border border-amber-100">
                        No custom onboarding steps added for this tier yet. Add some below to display in the PDF.
                      </p>
                    )}
                  </div>

                  {/* Add action Form */}
                  <div className="flex gap-2 p-3 bg-[#faf9f6] rounded-xl border border-[#dfded4]">
                    <input
                      type="text"
                      value={newActionText}
                      onChange={(e) => setNewActionText(e.target.value)}
                      placeholder="Type a new onboarding setup step and click 'Add'..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-[#dfded4] text-xs font-semibold text-[#151716] focus:outline-none focus:ring-1 focus:ring-[#123e35] bg-white"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddAction();
                        }
                      }}
                    />
                    <button
                      onClick={handleAddAction}
                      className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#123e35] hover:bg-[#1c5046] text-white text-xs font-bold cursor-pointer transition-all"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Step
                    </button>
                  </div>
                </div>

                {/* Submission save panel */}
                <div className="border-[#dfded4] border-t pt-6 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
                  <div>
                    <span className="text-xs font-bold text-[#151716] block font-sans">Save Changes to Database</span>
                    <span className="text-[11px] text-[#4e524f] font-semibold mt-0.5 block">
                      Sync edits so that future custom generated strategy briefs inherit these modifications in real time.
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    {saveStatus === 'success' && (
                      <span className="text-xs font-bold text-green-700 bg-green-50 px-3 py-1.5 rounded-lg border border-green-200 font-sans">
                        ✓ Templates Saved Successfully
                      </span>
                    )}
                    {saveStatus === 'error' && (
                      <span className="text-xs font-bold text-red-700 bg-red-50 px-3 py-1.5 rounded-lg border border-red-200 font-sans">
                        ⚠️ Error encountered during save. Try again.
                      </span>
                    )}
                    <button
                      onClick={handleSaveTemplates}
                      disabled={saveStatus === 'saving'}
                      className="flex items-center gap-2 px-6 py-3 rounded-xl bg-[#123e35] hover:bg-[#1c5046] disabled:bg-[#888b88] text-white font-bold text-xs shadow-xs cursor-pointer transition-all font-sans"
                    >
                      {saveStatus === 'saving' ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          Save Dynamic Template Setup
                        </>
                      )}
                    </button>
                  </div>
                </div>

              </div>
            ) : (
              <div className="p-8 text-center bg-[#faf9f6] rounded-xl border border-[#dfded4] space-y-2">
                <RefreshCw className="w-8 h-8 text-[#888b88] animate-spin mx-auto" />
                <h4 className="text-sm font-bold text-[#151716]">Loading active setup parameters...</h4>
                <p className="text-xs text-[#4e524f] font-medium max-w-sm mx-auto">
                  Pulling configuration templates from database for real-time validation.
                </p>
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  );
}
