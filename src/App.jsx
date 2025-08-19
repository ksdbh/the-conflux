// The Conflux — single-page Destiny 2 dashboard (vendors + bounties)
// Framework: React (Vite) with Tailwind. This is a front-end only PUBLIC OAuth flow.
// Notes:
//  - Add your allowed Origin and Redirect URL in the Bungie app settings.
//  - Create a .env file with:
//      VITE_PUBLIC_BUNGIE_API_KEY="YOUR_API_KEY"
//      VITE_PUBLIC_BUNGIE_CLIENT_ID="YOUR_CLIENT_ID"
//      VITE_PUBLIC_REDIRECT_URL="https://localhost:5173/oauth/callback"
//  - API Key is not treated as a secret by Bungie; it is Origin-checked. Still, rotate if exposed.
//  - This scaffold: login, store tokens, fetch memberships, profile, vendors; render simple grid.

import React, { useEffect, useMemo, useState } from "react";

const BUNGIE_BASE = "https://www.bungie.net";

function qs(params) {
  return new URLSearchParams(params).toString();
}

function useLocalStorage(key, initial) {
  const [val, setVal] = useState(() => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : initial;
  });
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(val));
  }, [key, val]);
  return [val, setVal];
}

const apiKey = import.meta.env.VITE_PUBLIC_BUNGIE_API_KEY;
const clientId = import.meta.env.VITE_PUBLIC_BUNGIE_CLIENT_ID;
const redirectUrl = import.meta.env.VITE_PUBLIC_REDIRECT_URL;

if (!apiKey || !clientId || !redirectUrl) {
  // Soft warning in dev console so we don't crash the page
  console.warn("[The Conflux] Missing env vars: VITE_PUBLIC_BUNGIE_API_KEY / VITE_PUBLIC_BUNGIE_CLIENT_ID / VITE_PUBLIC_REDIRECT_URL");
}

async function bungieFetch(path, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`${BUNGIE_BASE}${path}`, {
    method,
    headers: {
      "X-API-Key": apiKey,
      ...headers,
    },
    body,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json();
}

function LoginButton() {
  const login = () => {
    const state = crypto.getRandomValues(new Uint32Array(2)).join("-");
    sessionStorage.setItem("conflux_oauth_state", state);
    const url = `${BUNGIE_BASE}/en/OAuth/Authorize?${qs({
      client_id: clientId,
      response_type: "code",
      state,
    })}`;
    window.location.assign(url);
  };
  return (
    <button onClick={login} className="px-4 py-2 rounded-2xl shadow bg-white/5 border border-white/10 hover:bg-white/10">
      Sign in with Bungie.net
    </button>
  );
}

function useOAuth() {
  const [tokens, setTokens] = useLocalStorage("conflux_tokens", null);
  const [error, setError] = useState(null);

  // Handle redirect with `?code=`
  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code) return;
    const expected = sessionStorage.getItem("conflux_oauth_state");
    if (expected && state !== expected) {
      setError("State mismatch. Please try logging in again.");
      return;
    }

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
    });

    (async () => {
      try {
        const res = await fetch(`${BUNGIE_BASE}/platform/app/oauth/token/`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "X-API-Key": apiKey,
          },
          body,
        });
        if (!res.ok) throw new Error(`Token HTTP ${res.status}`);
        const json = await res.json();
        setTokens({
          accessToken: json.access_token,
          refreshToken: json.refresh_token,
          expiresIn: json.expires_in,
          obtainedAt: Date.now(),
        });
        // Clean the URL
        window.history.replaceState({}, document.title, redirectUrl);
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [setTokens]);

  const isExpired = useMemo(() => {
    if (!tokens) return true;
    const age = (Date.now() - tokens.obtainedAt) / 1000;
    return age > (tokens.expiresIn - 60); // refresh a minute early
  }, [tokens]);

  return { tokens, setTokens, isExpired, error };
}

async function authed(path, accessToken, options = {}) {
  return bungieFetch(path, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${accessToken}`,
    },
  });
}

function Section({ title, children, right }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4 shadow">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {right}
      </div>
      {children}
    </div>
  );
}

export default function TheConfluxApp() {
  const { tokens, isExpired, error } = useOAuth();
  const [user, setUser] = useState(null);
  const [membership, setMembership] = useState(null);
  const [characters, setCharacters] = useState([]);
  const [vendors, setVendors] = useState(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!tokens || isExpired) return;
    (async () => {
      try {
        setLoading(true);
        setMsg("Fetching memberships…");
        const me = await authed("/Platform/User/GetMembershipsForCurrentUser/", tokens.accessToken);
        setUser(me.Response?.bungieNetUser || null);
        const primary = me.Response?.destinyMemberships?.[0];
        if (!primary) throw new Error("No Destiny membership found.");
        setMembership(primary);

        setMsg("Fetching profile + characters…");
        const prof = await authed(`/Platform/Destiny2/${primary.membershipType}/Profile/${primary.membershipId}/?components=200,205`, tokens.accessToken);
        const chars = Object.values(prof.Response?.characters?.data || {});
        setCharacters(chars);

        if (chars[0]) {
          setMsg("Fetching vendors (this may be rate-limited)…");
          const v = await authed(`/Platform/Destiny2/${primary.membershipType}/Profile/${primary.membershipId}/Character/${chars[0].characterId}/Vendors/?components=402,400`, tokens.accessToken);
          setVendors(v.Response || null);
        }
        setMsg("");
      } catch (e) {
        setMsg(e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [tokens, isExpired]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-zinc-950 to-zinc-900 text-zinc-100 p-6">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">The Conflux</h1>
          <p className="text-sm opacity-70">All your Guardian intel in one flow</p>
        </div>
        {!tokens ? <LoginButton /> : <div className="text-sm opacity-80">Signed in</div>}
      </header>

      {error && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm">
          OAuth error: {error}
        </div>
      )}

      {msg && (
        <div className="mb-4 rounded-lg border border-white/10 bg-white/5 p-3 text-sm">
          {loading ? "⏳ " : "ℹ️ "}{msg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Section title="Guardian">
          {!user ? (
            <p className="text-sm opacity-80">Sign in to load your Destiny memberships.</p>
          ) : (
            <div className="text-sm">
              <div className="opacity-80">{user.uniqueName || user.displayName}</div>
              {membership && (
                <div className="mt-1 opacity-60">
                  Membership: {membership.membershipType} · {membership.membershipId}
                </div>
              )}
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {characters.map((c) => (
                  <div key={c.characterId} className="rounded-xl border border-white/10 p-3">
                    <div className="text-sm font-medium">Character {c.classType}</div>
                    <div className="text-xs opacity-70">Light {c.light} · {new Date(c.dateLastPlayed).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Section>

        <Section title="Vendors">
          {!vendors ? (
            <p className="text-sm opacity-80">Vendor data will appear after sign-in and character selection.</p>
          ) : (
            <VendorGrid vendors={vendors} />
          )}
        </Section>

        <Section title="Bounties (preview)">
          {!vendors ? (
            <p className="text-sm opacity-80">Bounties will be extracted from vendor sales (components 400/402).</p>
          ) : (
            <BountyList vendors={vendors} />
          )}
        </Section>
      </div>

      <footer className="mt-8 text-xs opacity-60">
        Built with the Bungie.net Destiny 2 API. This is a fan-made tool.
      </footer>
    </div>
  );
}

function VendorGrid({ vendors }) {
  const salesByVendor = vendors.sales?.data || {};
  const defs = vendors.itemComponents?.sockets?.data; // placeholder for future sockets/perks usage

  const entries = Object.entries(salesByVendor).slice(0, 12); // limit for demo

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {entries.map(([vendorHash, vendorData]) => (
        <div key={vendorHash} className="rounded-xl border border-white/10 p-3">
          <div className="text-sm font-semibold mb-2">Vendor {vendorHash}</div>
          <div className="grid grid-cols-3 gap-2">
            {Object.values(vendorData.saleItems || {}).slice(0, 9).map((item) => (
              <div key={item.saleItemHash} className="rounded-lg border border-white/10 p-2 text-center text-xs">
                <div className="truncate">Item {item.itemHash}</div>
                <div className="opacity-60">Cost x{(item.costs || []).reduce((a,c)=>a+c.quantity,0)}</div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function BountyList({ vendors }) {
  // Very rough filter: in a real app, look up itemHash in Manifest (DestinyInventoryItemDefinition)
  // and filter where itemCategoryHashes include Bounty category. Here we just dump placeholders.
  const salesByVendor = vendors.sales?.data || {};
  const allItems = Object.values(salesByVendor).flatMap(v => Object.values(v.saleItems || {}));
  const bountyLike = allItems.slice(0, 15); // placeholder subset

  return (
    <ul className="space-y-2 text-sm">
      {bountyLike.length === 0 && <li className="opacity-70">No bounties detected yet.</li>}
      {bountyLike.map((i, idx) => (
        <li key={idx} className="rounded-lg border border-white/10 p-2">
          Potential Bounty · itemHash {i.itemHash} · requires Manifest lookup
        </li>
      ))}
    </ul>
  );
}
