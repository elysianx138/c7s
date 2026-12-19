async function request(path, options) {
  const response = await fetch(path, options)
  if (!response.ok) throw new Error(`Dashboard API: HTTP ${response.status}`)
  return response.json()
}

export const source = {
  getDashboard: ({ platform }) => request(`/api/dashboard?platform=${encodeURIComponent(platform)}`),
  saveNote: ({ articleSlug, note }) => request('/api/note', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ articleSlug, note }),
  }),
  exportData: () => request('/api/export'),
}
