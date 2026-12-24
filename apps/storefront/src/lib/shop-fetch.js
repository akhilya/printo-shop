export function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const parent = options.signal
  if (parent) {
    if (parent.aborted) controller.abort()
    else parent.addEventListener("abort", () => controller.abort(), { once: true })
  }
  return fetch(url, { ...options, signal: controller.signal }).finally(() => {
    clearTimeout(timer)
  })
}

export async function fetchWithRetry(
  url,
  options = {},
  { timeoutMs = 15000, attempts = 3, waitMs = 400 } = {}
) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fetchWithTimeout(url, options, timeoutMs)
    } catch (error) {
      lastError = error
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, waitMs * attempt))
      }
    }
  }
  throw lastError
}
