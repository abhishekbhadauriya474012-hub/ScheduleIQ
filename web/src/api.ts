const apiBase = import.meta.env.VITE_API_URL ?? "/api";

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers },
  });
  if (!res.ok) throw Object.assign(new Error(`${res.status}`), await res.json().catch(() => ({})));
  return res.json();
}
