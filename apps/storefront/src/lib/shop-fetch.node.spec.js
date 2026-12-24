import { describe, it, mock } from "node:test"
import assert from "node:assert/strict"
import { fetchWithRetry, fetchWithTimeout } from "./shop-fetch.js"

describe("shop fetch", () => {
  it("aborts a request that exceeds the timeout", async () => {
    const original = globalThis.fetch
    globalThis.fetch = mock.fn((_url, options) => {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          const error = new Error("aborted")
          error.name = "AbortError"
          reject(error)
        })
      })
    })
    try {
      await assert.rejects(
        () => fetchWithTimeout("https://example.test/config", {}, 20),
        { name: "AbortError" }
      )
    } finally {
      globalThis.fetch = original
    }
  })

  it("retries a failed request and returns the later success", async () => {
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = mock.fn(async () => {
      calls++
      if (calls === 1) throw new Error("network")
      return { ok: true }
    })
    try {
      const res = await fetchWithRetry(
        "https://example.test/config",
        {},
        { timeoutMs: 50, attempts: 3, waitMs: 1 }
      )
      assert.equal(res.ok, true)
      assert.equal(calls, 2)
    } finally {
      globalThis.fetch = original
    }
  })
})
