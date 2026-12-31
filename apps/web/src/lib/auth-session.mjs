export async function restoreAuthSession(auth) {
  if (!auth || typeof auth.getSession !== "function") {
    throw new Error("SUPABASE_AUTH_UNAVAILABLE");
  }
  const result = await auth.getSession();
  if (result?.error) throw result.error;
  return result?.data?.session ?? null;
}
