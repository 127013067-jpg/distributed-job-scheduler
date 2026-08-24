import React, { useState, useEffect } from 'react';
import {
  Server,
  Database,
  Shield,
  Key,
  Users,
  FolderKanban,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  Code,
  Layers,
  Clock,
  Play,
  RotateCcw,
  XCircle,
  Calendar,
  Zap,
} from 'lucide-react';

interface HealthData {
  status: string;
  database: string;
}

export default function App() {
  const [health, setHealth] = useState<HealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'jobs' | 'schedules' | 'queues' | 'api' | 'auth'>('overview');
  const [testEmail, setTestEmail] = useState('');
  const [testPassword, setTestPassword] = useState('');
  const [authResponse, setAuthResponse] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // Job creator interactive state
  const [jobTypes, setJobTypes] = useState<any[]>([]);

  const fetchHealth = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/health');
      const data = await res.json();
      if (data.success) {
        setHealth(data.data);
      } else {
        setHealth(null);
      }
    } catch {
      setHealth(null);
    } finally {
      setLoading(false);
    }
  };

  const fetchJobTypes = async () => {
    try {
      // Job types can be fetched if logged in or open
    } catch (e) {
      // Ignore
    }
  };

  useEffect(() => {
    fetchHealth();
    const interval = setInterval(fetchHealth, 10000);
    return () => clearInterval(interval);
  }, []);

  const handleTestLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthResponse(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: testEmail, password: testPassword }),
      });
      const data = await res.json();
      setAuthResponse(data);
    } catch (err: any) {
      setAuthResponse({ success: false, error: { message: err.message } });
    } finally {
      setAuthLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased selection:bg-indigo-500 selection:text-white">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
              <Server className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-lg text-slate-100 tracking-tight">
                Distributed Job Engine
              </h1>
              <p className="text-xs text-slate-400">Queue Engine, Scheduling & Batch Pipeline (Phase 4)</p>
            </div>
          </div>

          <div className="flex items-center space-x-4">
            <div className="flex items-center space-x-2 px-3 py-1 rounded-full bg-slate-800/80 border border-slate-700 text-xs">
              <span
                className={`w-2 h-2 rounded-full ${
                  health?.status === 'healthy' ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'
                }`}
              />
              <span className="text-slate-300">
                {loading ? 'Checking...' : health?.status === 'healthy' ? 'System Online' : 'System Degraded'}
              </span>
            </div>
            <button
              onClick={fetchHealth}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 transition-colors"
              title="Refresh Health"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-4 mb-8">
          <button
            onClick={() => setActiveTab('overview')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'overview'
                ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            Overview & Status
          </button>
          <button
            onClick={() => setActiveTab('jobs')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'jobs'
                ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            Job Lifecycle & Batch
          </button>
          <button
            onClick={() => setActiveTab('schedules')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'schedules'
                ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            Cron Scheduler Engine
          </button>
          <button
            onClick={() => setActiveTab('queues')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'queues'
                ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            Queues & Retry Policies
          </button>
          <button
            onClick={() => setActiveTab('api')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'api'
                ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            API Endpoints & Specs
          </button>
          <button
            onClick={() => setActiveTab('auth')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'auth'
                ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            Auth Tester
          </button>
        </div>

        {/* Tab 1: Overview */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* System Status Cards */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
              <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    HTTP API Engine
                  </span>
                  <Server className="w-5 h-5 text-indigo-400" />
                </div>
                <div className="text-2xl font-bold text-slate-100 mb-1">Port 3000</div>
                <p className="text-xs text-slate-400">Express 4.21 with Zod validation and OpenAPI spec</p>
              </div>

              <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    PostgreSQL Store
                  </span>
                  <Database className="w-5 h-5 text-emerald-400" />
                </div>
                <div className="text-2xl font-bold text-slate-100 mb-1">
                  {health?.database === 'connected' ? 'Online' : 'Connecting...'}
                </div>
                <p className="text-xs text-slate-400">Prisma Client with transactional batch and indexing</p>
              </div>

              <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Scheduler Daemon
                  </span>
                  <Clock className="w-5 h-5 text-cyan-400" />
                </div>
                <div className="text-2xl font-bold text-slate-100 mb-1">Active (5s Loop)</div>
                <p className="text-xs text-slate-400">Promotes SCHEDULED → QUEUED & evaluates cron expressions</p>
              </div>

              <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Job Type Registry
                  </span>
                  <Zap className="w-5 h-5 text-amber-400" />
                </div>
                <div className="text-2xl font-bold text-slate-100 mb-1">8 Standard Types</div>
                <p className="text-xs text-slate-400">EMAIL, REPORT, ETL, HTTP, TEST, SLEEP, etc.</p>
              </div>
            </div>

            {/* Architectural Modules */}
            <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800">
              <h2 className="text-base font-semibold text-slate-100 mb-4 flex items-center gap-2">
                <Code className="w-5 h-5 text-indigo-400" />
                Phase 4 Implemented Capabilities
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                <div className="p-4 rounded-lg bg-slate-950/60 border border-slate-800/80 space-y-2">
                  <div className="font-semibold text-slate-200 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-400" />
                    Job Ingestion & Idempotency
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Immediate, delayed, and scheduled job ingestion with queue-scoped deduplication, priority weights (1-10), and custom payload envelopes.
                  </p>
                </div>

                <div className="p-4 rounded-lg bg-slate-950/60 border border-slate-800/80 space-y-2">
                  <div className="font-semibold text-slate-200 flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-400" />
                    Atomic Batch Creation
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Atomic transaction-backed batch submission (<code className="text-indigo-400">/api/jobs/batch</code>) ensuring all-or-nothing guarantees with unified batch IDs.
                  </p>
                </div>

                <div className="p-4 rounded-lg bg-slate-950/60 border border-slate-800/80 space-y-2">
                  <div className="font-semibold text-slate-200 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-emerald-400" />
                    Cron & Recurring Scheduling
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Standard 5-field cron parsing with timezone calculation, nextRunAt recalculation, pause/resume controls, and automatic job spawning.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Job Lifecycle */}
        {activeTab === 'jobs' && (
          <div className="space-y-6">
            <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
              <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                <Play className="w-5 h-5 text-indigo-400" />
                Job Engine & State Machine
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Jobs transition through strict state machine steps:
              </p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold text-amber-400 uppercase">SCHEDULED</div>
                  <div className="text-xs text-slate-400 mt-1">Future execution time. Promoted to QUEUED by scheduler daemon when due.</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold text-blue-400 uppercase">QUEUED</div>
                  <div className="text-xs text-slate-400 mt-1">Ready in priority queue to be claimed by Phase 5 workers.</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold text-cyan-400 uppercase">RUNNING</div>
                  <div className="text-xs text-slate-400 mt-1">Locked by a worker process with active heartbeat.</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold text-emerald-400 uppercase">COMPLETED</div>
                  <div className="text-xs text-slate-400 mt-1">Successfully processed. Result payload and duration persisted.</div>
                </div>
              </div>

              <div className="mt-6 border-t border-slate-800 pt-4">
                <h3 className="text-sm font-semibold text-slate-200 mb-3">Interactive Endpoints:</h3>
                <div className="space-y-2 text-xs font-mono">
                  <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-300 font-bold">POST</span>
                    <span className="text-slate-300">/api/jobs</span>
                    <span className="text-slate-500">— Create Immediate, Delayed, or Scheduled Job</span>
                  </div>
                  <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-300 font-bold">POST</span>
                    <span className="text-slate-300">/api/jobs/batch</span>
                    <span className="text-slate-500">— Atomic batch creation inside transaction</span>
                  </div>
                  <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="px-2 py-0.5 rounded bg-blue-900/60 text-blue-300 font-bold">GET</span>
                    <span className="text-slate-300">/api/jobs</span>
                    <span className="text-slate-500">— Query and filter jobs (status, priority, date ranges, search)</span>
                  </div>
                  <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="px-2 py-0.5 rounded bg-amber-900/60 text-amber-300 font-bold">POST</span>
                    <span className="text-slate-300">/api/jobs/:id/cancel</span>
                    <span className="text-slate-500">— Cancel job (disallows completed jobs)</span>
                  </div>
                  <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="px-2 py-0.5 rounded bg-indigo-900/60 text-indigo-300 font-bold">POST</span>
                    <span className="text-slate-300">/api/jobs/:id/retry</span>
                    <span className="text-slate-500">— Manual retry foundation for failed or cancelled jobs</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Schedules */}
        {activeTab === 'schedules' && (
          <div className="space-y-6">
            <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
              <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                <Calendar className="w-5 h-5 text-emerald-400" />
                Recurring Cron Scheduler Management
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Create cron-driven recurring schedules that automatically generate jobs inside specified queues:
              </p>
              <div className="space-y-2 text-xs font-mono">
                <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                  <span className="px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-300 font-bold">POST</span>
                  <span className="text-slate-300">/api/scheduled-jobs</span>
                  <span className="text-slate-500">— Create cron schedule (e.g. "0 9 * * *")</span>
                </div>
                <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                  <span className="px-2 py-0.5 rounded bg-blue-900/60 text-blue-300 font-bold">GET</span>
                  <span className="text-slate-300">/api/scheduled-jobs</span>
                  <span className="text-slate-500">— List recurring schedules with nextRunAt calculations</span>
                </div>
                <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                  <span className="px-2 py-0.5 rounded bg-amber-900/60 text-amber-300 font-bold">POST</span>
                  <span className="text-slate-300">/api/scheduled-jobs/:id/pause</span>
                  <span className="text-slate-500">— Pause recurring schedule</span>
                </div>
                <div className="flex items-center gap-2 p-2 bg-slate-950 rounded border border-slate-800">
                  <span className="px-2 py-0.5 rounded bg-purple-900/60 text-purple-300 font-bold">POST</span>
                  <span className="text-slate-300">/api/scheduled-jobs/:id/resume</span>
                  <span className="text-slate-500">— Resume recurring schedule with recalculated nextRunAt</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: Queues */}
        {activeTab === 'queues' && (
          <div className="space-y-6">
            <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
              <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                <Layers className="w-5 h-5 text-indigo-400" />
                Queue & Retry Policy Management
              </h2>
              <p className="text-sm text-slate-400">
                Queues govern concurrency limits, rate limiting windows, and default retry policies:
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="font-semibold text-slate-200 mb-1">Fixed Delay</div>
                  <p className="text-xs text-slate-400">Constant retry interval between attempts (e.g. 10s, 10s, 10s)</p>
                </div>
                <div className="p-4 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="font-semibold text-slate-200 mb-1">Linear Backoff</div>
                  <p className="text-xs text-slate-400">Linear increment per retry attempt (e.g. 10s, 20s, 30s)</p>
                </div>
                <div className="p-4 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="font-semibold text-slate-200 mb-1">Exponential Backoff</div>
                  <p className="text-xs text-slate-400">Exponential growth with multiplier and jitter (e.g. 10s, 20s, 40s, 80s)</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 5: API Endpoints */}
        {activeTab === 'api' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between p-4 rounded-xl bg-indigo-950/30 border border-indigo-900/50">
              <div>
                <h3 className="text-sm font-semibold text-indigo-200">OpenAPI 3.0 Specification</h3>
                <p className="text-xs text-indigo-300/70">Raw OpenAPI specification JSON is available directly</p>
              </div>
              <a
                href="/api/docs/spec.json"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
              >
                <span>View Spec JSON</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        {/* Tab 6: Auth Verification */}
        {activeTab === 'auth' && (
          <div className="max-w-xl mx-auto space-y-6">
            <div className="p-6 rounded-xl bg-slate-900/80 border border-slate-800">
              <h2 className="text-base font-semibold text-slate-100 mb-2">Test Authentication Endpoint</h2>
              <p className="text-xs text-slate-400 mb-6">
                Verify JWT login against seeded users (e.g., owner@example.com / Admin123!)
              </p>

              <form onSubmit={handleTestLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Email Address</label>
                  <input
                    type="email"
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="owner@example.com"
                    required
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
                  <input
                    type="password"
                    value={testPassword}
                    onChange={(e) => setTestPassword(e.target.value)}
                    placeholder="••••••••••••"
                    required
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-semibold text-white transition-colors flex items-center justify-center gap-2"
                >
                  {authLoading && <RefreshCw className="w-4 h-4 animate-spin" />}
                  <span>Authenticate & Generate Token</span>
                </button>
              </form>

              {authResponse && (
                <div className="mt-6 p-4 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold text-slate-300 mb-2">Response:</div>
                  <pre className="text-xs font-mono text-indigo-300 overflow-x-auto p-2 bg-slate-900/80 rounded">
                    {JSON.stringify(authResponse, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
