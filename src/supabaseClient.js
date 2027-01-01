import { createClient } from '@supabase/supabase-js'
import { getPwaAuthScope } from './utils/pwaAuthScope'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || ''
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

const isValidSupabaseUrl = (value) => typeof value === 'string' && value.includes('supabase.co')
const createAuthStorage = (rememberPreferenceKey) => {
  let rememberAuthSession = typeof window === 'undefined'
    ? true
    : window.localStorage.getItem(rememberPreferenceKey) !== 'false'

  return {
    storage: {
      getItem(key) {
        if (typeof window === 'undefined') return null
        return rememberAuthSession
          ? window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key)
          : window.sessionStorage.getItem(key)
      },
      setItem(key, value) {
        if (typeof window === 'undefined') return
        const preferred = rememberAuthSession ? window.localStorage : window.sessionStorage
        const other = rememberAuthSession ? window.sessionStorage : window.localStorage
        other.removeItem(key)
        preferred.setItem(key, value)
      },
      removeItem(key) {
        if (typeof window === 'undefined') return
        window.localStorage.removeItem(key)
        window.sessionStorage.removeItem(key)
      }
    },
    setRemember(remember) {
      rememberAuthSession = Boolean(remember)
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(rememberPreferenceKey, String(rememberAuthSession))
      }
    }
  }
}

const mainAuthStorage = createAuthStorage('paz-main-auth-remember-me')
const shopAuthStorage = createAuthStorage('paz-shop-auth-remember-me')
const plannerAuthStorage = createAuthStorage('paz-planner-auth-remember-me')
const worldAuthStorage = createAuthStorage('paz-world-auth-remember-me')
const currentPwaAuthScope = typeof window === 'undefined' ? null : getPwaAuthScope(window.location.pathname)

let supabase

if (isValidSupabaseUrl(supabaseUrl)) {
  supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      detectSessionInUrl: currentPwaAuthScope === null,
      autoRefreshToken: true,
      storage: mainAuthStorage.storage
    }
  })
} else {
  const noopQuery = () => ({
    select: async () => ({ data: [], error: null }),
    insert: async () => ({ data: [], error: null }),
    update: async () => ({ data: [], error: null }),
    delete: async () => ({ data: [], error: null }),
    upsert: async () => ({ data: [], error: null }),
    eq: () => noopQuery(),
    order: () => noopQuery(),
    limit: () => noopQuery(),
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: null }),
    match: () => noopQuery()
  })

  supabase = {
    from: () => noopQuery(),
    rpc: async () => ({ data: null, error: null }),
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signInWithPassword: async () => ({ data: { session: null, user: null }, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: { user: null }, error: null }),
      signIn: async () => ({ data: null, error: null }),
      signOut: async () => ({ error: null }),
      getUser: async () => ({ data: { user: null }, error: null })
    },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        download: async () => ({ error: null }),
        getPublicUrl: () => ({ data: { publicUrl: '' } })
      })
    }
  }
}

export const isSupabaseStub = !isValidSupabaseUrl(supabaseUrl)
export { supabase }
const createPwaClient = (scope, storageKey, appAuthStorage) => {
  if (isSupabaseStub) return supabase
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      detectSessionInUrl: currentPwaAuthScope === scope,
      autoRefreshToken: true,
      storage: appAuthStorage.storage,
      storageKey
    }
  })
}

export const shopSupabase = createPwaClient('shop', 'paz-shop-auth-token', shopAuthStorage)
export const plannerSupabase = createPwaClient('planner', 'paz-planner-auth-token', plannerAuthStorage)
export const worldSupabase = createPwaClient('world', 'paz-world-auth-token', worldAuthStorage)

export function setWebAuthRememberMe(remember) {
  mainAuthStorage.setRemember(remember)
}

export function setShopAuthRememberMe(remember) {
  shopAuthStorage.setRemember(remember)
}
