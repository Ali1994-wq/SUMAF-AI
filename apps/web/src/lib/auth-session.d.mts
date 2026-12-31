export function restoreAuthSession(auth: { getSession: () => Promise<{ data?: { session?: any }; error?: Error | null }> }): Promise<any>;
