import { execAsync } from "ags/process"
import { createPoll } from "ags/time"
import Gio from "gi://Gio?version=2.0"
import GLib from "gi://GLib?version=2.0"

const USAGE_POLL_INTERVAL_MS = 5 * 60 * 1000
const CODEX_TIMEOUT_MS = 15 * 1000

type UsageWindow = {
  remainingPercent: number
  durationMinutes?: number | null
  resetsAt?: number
}

type UsageReading = {
  windows: UsageWindow[]
  stale: boolean
}

type GeminiUsagePayload = {
  command?: {
    data?: {
      groups?: Array<{
        buckets?: Array<{
          id?: string
          remaining_fraction?: number
          reset_time?: string
        }>
      }>
    }
  }
}

type CodexRateLimitWindow = {
  usedPercent: number
  windowDurationMins?: number | null
  resetsAt?: number | null
}

type CodexRateLimitBucket = {
  limitId?: string | null
  primary?: CodexRateLimitWindow | null
  secondary?: CodexRateLimitWindow | null
}

type CodexRateLimits = {
  rateLimits?: CodexRateLimitBucket | null
  rateLimitsByLimitId?: Record<string, CodexRateLimitBucket> | null
}

function findCommand(name: string): string | null {
  const localPath = GLib.build_filenamev([
    GLib.get_home_dir(),
    ".local",
    "bin",
    name,
  ])
  return GLib.find_program_in_path(name) ?? GLib.find_program_in_path(localPath)
}

async function fetchGeminiUsage(): Promise<UsageWindow[]> {
  const command = findCommand("agy")
  if (!command) return []

  const stdout = await execAsync([command, "usage", "--json"])
  const payload = JSON.parse(stdout) as GeminiUsagePayload | null
  const groups = payload?.command?.data?.groups ?? []
  for (const group of groups) {
    const bucket = group.buckets?.find((entry) => entry.id === "gemini-weekly")
    const remainingFraction = bucket?.remaining_fraction
    if (
      typeof remainingFraction !== "number" ||
      !Number.isFinite(remainingFraction)
    ) {
      continue
    }

    const resetsAt = Date.parse(bucket?.reset_time ?? "")
    return [
      {
        remainingPercent: Math.min(1, Math.max(0, remainingFraction)) * 100,
        durationMinutes: 7 * 24 * 60,
        resetsAt: Number.isFinite(resetsAt) ? resetsAt : undefined,
      },
    ]
  }
  throw new Error("Gemini weekly quota missing")
}

async function readCodexRateLimits(command: string): Promise<CodexRateLimits> {
  const process = Gio.Subprocess.new(
    [command, "app-server", "--listen", "stdio://"],
    Gio.SubprocessFlags.STDIN_PIPE |
      Gio.SubprocessFlags.STDOUT_PIPE |
      Gio.SubprocessFlags.STDERR_SILENCE,
  )
  const input = Gio.DataOutputStream.new(process.get_stdin_pipe()!)
  const output = Gio.DataInputStream.new(process.get_stdout_pipe()!)
  const cancellable = new Gio.Cancellable()
  const timer = setTimeout(() => cancellable.cancel(), CODEX_TIMEOUT_MS)

  const send = (message: object) =>
    input.put_string(`${JSON.stringify(message)}\n`, cancellable)

  async function readReply(id: number): Promise<unknown> {
    while (true) {
      const line = await new Promise<string | null>((resolve, reject) => {
        output.read_line_async(
          GLib.PRIORITY_DEFAULT,
          cancellable,
          (_, result) => {
            try {
              const [text] = output.read_line_finish_utf8(result)
              resolve(text)
            } catch (error) {
              reject(error)
            }
          },
        )
      })
      if (line === null) {
        throw new Error("Codex app-server exited before replying")
      }
      const reply = JSON.parse(line) as {
        id?: number
        result?: unknown
        error?: unknown
      }
      if (reply.id !== id) continue
      if (reply.error || !reply.result) {
        throw new Error("Codex quota request failed")
      }
      return reply.result
    }
  }

  try {
    send({
      id: 0,
      method: "initialize",
      params: { clientInfo: { name: "status-bar", version: "1" } },
    })
    await readReply(0)
    send({ method: "initialized" })
    send({ id: 1, method: "account/rateLimits/read" })
    return (await readReply(1)) as CodexRateLimits
  } finally {
    clearTimeout(timer)
    process.force_exit()
  }
}

async function fetchCodexUsage(): Promise<UsageWindow[]> {
  const command = findCommand("codex")
  if (!command) return []

  const { rateLimits, rateLimitsByLimitId } = await readCodexRateLimits(command)
  const bucket =
    rateLimitsByLimitId?.codex ??
    (!rateLimits?.limitId || rateLimits.limitId === "codex" ? rateLimits : null)
  const windows: UsageWindow[] = []
  for (const window of [bucket?.primary, bucket?.secondary]) {
    if (!window || !Number.isFinite(window.usedPercent)) continue

    const resetsAt = (window.resetsAt ?? NaN) * 1000
    windows.push({
      remainingPercent: Math.min(100, Math.max(0, 100 - window.usedPercent)),
      durationMinutes: window.windowDurationMins,
      resetsAt: Number.isFinite(resetsAt) ? resetsAt : undefined,
    })
  }
  return windows.sort((a, b) => a.remainingPercent - b.remainingPercent)
}

function pollUsage(fetchWindows: () => Promise<UsageWindow[]>) {
  let pending: Promise<UsageReading | null> | undefined
  return createPoll<UsageReading | null>(
    null,
    USAGE_POLL_INTERVAL_MS,
    (previous) => {
      pending ??= fetchWindows()
        .then((windows) =>
          windows.length > 0 ? { windows, stale: false } : null,
        )
        .catch(() => previous && { ...previous, stale: true })
        .finally(() => {
          pending = undefined
        })
      return pending
    },
  )
}

export const geminiUsage = pollUsage(fetchGeminiUsage)
export const codexUsage = pollUsage(fetchCodexUsage)
