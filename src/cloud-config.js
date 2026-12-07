// Supabase project shared with the Compliance and NCM apps; this app uses its own table (qa_records) and bucket (qa-photos).
// The publishable key is meant to be public: access is controlled by sign-in, row-level security and sign-ups being off.
// Never put a service_role / secret key here.
export const CLOUD = {
  url: 'https://kelykmqzfajgzfogtkua.supabase.co',
  anonKey: 'sb_publishable_pkBX2jjs4tNWPzApAYIRBw_WBufmRaN',
};
