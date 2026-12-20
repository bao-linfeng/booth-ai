export async function unwrap<T>(request: Promise<{ code: number; data: T }>): Promise<T> {
  const response = await request
  if (response.code !== 0) throw new Error('Design request unavailable')
  return response.data
}
