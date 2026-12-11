import React, { useState } from 'react';
import { Lock, User, Sparkles, MapPin, ShieldCheck, ExternalLink } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { RaisLogo } from '../components/RaisLogo';

export const LoginPage = () => {
  const { login, loading } = useAuth();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const res = await login(username.trim(), password);
    if (!res.success) {
      setError(res.error);
    }
  };

  const handleSelectUser = (u) => {
    setUsername(u);
    setPassword('');
    setError('');
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4 selection:bg-amber-500 selection:text-slate-950">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl space-y-6">
        
        {/* Brand Header */}
        <div className="text-center space-y-3">
          <div className="relative mx-auto w-20 h-20 rounded-2xl p-1 bg-gradient-to-tr from-amber-500 via-amber-300 to-amber-600 shadow-2xl shadow-amber-500/25">
            <div className="w-full h-full bg-[#0b1329] rounded-[14px] flex items-center justify-center p-1 overflow-hidden">
              <RaisLogo alt="RAIS Agencies Logo" className="w-full h-full object-contain filter drop-shadow" />
            </div>
          </div>
          <h1 className="text-2xl font-black tracking-wider text-white">RAIS AGENCIES</h1>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">
            Wholesale Cold-Chain & Cafe Food Distribution
          </p>
          <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1">
            <MapPin className="w-3.5 h-3.5 text-amber-500" />
            Beside Indel Money Bank, Reddies Colony, Rayachoty - 516269
          </p>
        </div>

        {/* Error message */}
        {error && (
          <div className="p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs font-semibold text-center">
            {error}
          </div>
        )}

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1.5">
              Username
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-amber-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-amber-500 transition-colors"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl shadow-lg shadow-amber-500/20 transition-all flex items-center justify-center gap-2 mt-2"
          >
            {loading ? 'Authenticating...' : 'Sign In to Workspace'}
          </button>
        </form>

        {/* Select User Role */}
        <div className="pt-4 border-t border-slate-800">
          <p className="text-[10px] uppercase font-bold tracking-wider text-slate-500 text-center mb-2.5">
            Select User Role:
          </p>
          <div className="grid grid-cols-3 gap-2 text-center text-[10px]">
            <button
              type="button"
              onClick={() => handleSelectUser('admin')}
              className={`p-2 rounded-lg border font-bold uppercase transition-all ${
                username === 'admin'
                  ? 'bg-amber-500/10 border-amber-500/50 text-amber-400'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
              }`}
            >
              Administrator
            </button>
            <button
              type="button"
              onClick={() => handleSelectUser('operator')}
              className={`p-2 rounded-lg border font-bold uppercase transition-all ${
                username === 'operator'
                  ? 'bg-amber-500/10 border-amber-500/50 text-amber-400'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
              }`}
            >
              Operator
            </button>
            <button
              type="button"
              onClick={() => handleSelectUser('viewer')}
              className={`p-2 rounded-lg border font-bold uppercase transition-all ${
                username === 'viewer'
                  ? 'bg-amber-500/10 border-amber-500/50 text-amber-400'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
              }`}
            >
              Viewer
            </button>
          </div>
        </div>

        {/* Public Visitor & Restaurant Leads Access */}
        <div className="pt-4 border-t border-slate-800 text-center space-y-1">
          <p className="text-[11px] text-slate-400">
            Visiting as a Restaurant Partner or Commercial Chef?
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs pt-1">
            <a
              href="https://rais-agencies-rct.github.io/#/products"
              target="_blank"
              rel="noopener noreferrer"
              className="text-amber-400 hover:text-amber-300 font-bold underline inline-flex items-center gap-1"
            >
              <span>Browse Photo Catalogue</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <span className="text-slate-600 hidden sm:inline">•</span>
            <a
              href="https://wa.me/919347453135"
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-400 hover:text-emerald-300 font-bold underline inline-flex items-center gap-1"
            >
              <span>WhatsApp Order Desk</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

      </div>
    </div>
  );
};
