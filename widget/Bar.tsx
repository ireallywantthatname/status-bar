import app from "ags/gtk4/app"
import { Astal, Gtk, Gdk } from "ags/gtk4"
import { Accessor, createBinding, For, onCleanup } from "ags"
import { execAsync } from "ags/process"
import { createPoll } from "ags/time"
import GLib from "gi://GLib?version=2.0"
import Hyprland from "gi://AstalHyprland"
import PangoCairo from "gi://PangoCairo"

const USAGE_POLL_INTERVAL_MS = 5 * 60 * 1000
const AGY_BIN =
  GLib.find_program_in_path("agy") ??
  GLib.build_filenamev([GLib.get_home_dir(), ".local", "bin", "agy"])

type UsageBucket = {
  id?: string
  remaining_fraction?: number
}

type UsagePayload = {
  command?: {
    data?: {
      groups?: Array<{
        buckets?: UsageBucket[]
      }>
    }
  }
}

function parseGeminiWeeklyUsage(stdout: string): string | null {
  const payload = JSON.parse(stdout) as UsagePayload
  const groups = payload.command?.data?.groups ?? []
  for (const group of groups) {
    const bucket = group.buckets?.find((b) => b.id === "gemini-weekly")
    if (typeof bucket?.remaining_fraction === "number") {
      const percent = Math.round(
        Math.min(1, Math.max(0, bucket.remaining_fraction)) * 100,
      )
      return `${percent}%`
    }
  }
  return null
}

let usageFetchInFlight = false

async function fetchGeminiWeeklyUsage(prev: string): Promise<string> {
  if (usageFetchInFlight) return prev
  usageFetchInFlight = true
  try {
    const stdout = await execAsync([AGY_BIN, "usage", "--json"])
    return parseGeminiWeeklyUsage(stdout) ?? prev
  } catch (error) {
    console.error(error)
    return prev
  } finally {
    usageFetchInFlight = false
  }
}

const geminiWeeklyUsage = createPoll(
  "",
  USAGE_POLL_INTERVAL_MS,
  fetchGeminiWeeklyUsage,
)

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

function formatDate() {
  const now = new Date()
  return `${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`
}

function formatTime() {
  const now = new Date()
  const hours = String(now.getHours()).padStart(2, "0")
  const minutes = String(now.getMinutes()).padStart(2, "0")
  return `${hours}:${minutes}`
}

function RotatedLabel({
  class: className,
  label,
  visible = true,
}: {
  class?: string
  label: string | Accessor<string>
  visible?: boolean | Accessor<boolean>
}) {
  const getText = () => (typeof label === "string" ? label : label.get())

  return (
    <drawingarea
      class={className}
      visible={visible}
      hexpand={false}
      vexpand={false}
      halign={Gtk.Align.CENTER}
      $={(self) => {
        function sync() {
          const layout = self.create_pango_layout(getText())
          const [w, h] = layout.get_pixel_size()
          self.set_content_width(h + 4)
          self.set_content_height(w)
          self.queue_draw()
        }

        sync()
        self.connect("realize", sync)

        if (typeof label !== "string") {
          const unsub = label.subscribe(sync)
          onCleanup(unsub)
        }

        self.set_draw_func((_area, cr, width, height) => {
          const layout = self.create_pango_layout(getText())
          const [w, h] = layout.get_pixel_size()
          const color = self.get_color()
          cr.setSourceRGBA(color.red, color.green, color.blue, color.alpha)
          cr.translate((width + h) / 2 + 1.5, Math.max(0, (height - w) / 2))
          cr.rotate(Math.PI / 2)
          PangoCairo.show_layout(cr, layout)
        })
      }}
    />
  )
}

function Workspaces() {
  const hypr = Hyprland.get_default()

  if (!hypr) {
    return (
      <box
        class="Workspaces"
        orientation={Gtk.Orientation.VERTICAL}
        halign={Gtk.Align.CENTER}
      />
    )
  }

  const workspaces = createBinding(
    hypr,
    "workspaces",
  )((list) => list.filter((ws) => ws.id > 0).sort((a, b) => a.id - b.id))
  const focusedId = createBinding(hypr, "focusedWorkspace", "id")

  return (
    <box
      class="Workspaces"
      orientation={Gtk.Orientation.VERTICAL}
      halign={Gtk.Align.CENTER}
    >
      <For each={workspaces} id={(ws) => ws.id}>
        {(ws) => (
          <button
            class={focusedId((id) => (id === ws.id ? "current" : ""))}
            canFocus={false}
            focusOnClick={false}
            halign={Gtk.Align.CENTER}
            onClicked={() =>
              execAsync([
                "hyprctl",
                "dispatch",
                `hl.dsp.focus({ workspace = ${ws.id} })`,
              ]).catch(console.error)
            }
          >
            <label label={String(ws.id)} />
          </button>
        )}
      </For>
    </box>
  )
}

function GeminiUsage() {
  return (
    <RotatedLabel
      class="Usage"
      label={geminiWeeklyUsage}
      visible={geminiWeeklyUsage((value) => value.length > 0)}
    />
  )
}

function Clock() {
  const date = createPoll(formatDate(), 1000, formatDate)
  const time = createPoll(formatTime(), 1000, formatTime)

  return (
    <box
      class="Clock"
      orientation={Gtk.Orientation.VERTICAL}
      spacing={8}
      halign={Gtk.Align.CENTER}
    >
      <RotatedLabel class="Date" label={date} />
      <RotatedLabel class="Time" label={time} />
    </box>
  )
}

export default function Bar(gdkmonitor: Gdk.Monitor) {
  const { TOP, RIGHT, BOTTOM } = Astal.WindowAnchor

  return (
    <window
      visible
      name="bar"
      class="Bar"
      namespace="bar"
      gdkmonitor={gdkmonitor}
      exclusivity={Astal.Exclusivity.EXCLUSIVE}
      anchor={TOP | RIGHT | BOTTOM}
      application={app}
    >
      <centerbox
        class="Panel"
        orientation={Gtk.Orientation.VERTICAL}
        cssName="centerbox"
      >
        <box
          $type="start"
          class="Start"
          orientation={Gtk.Orientation.VERTICAL}
          halign={Gtk.Align.CENTER}
        >
          <Workspaces />
        </box>
        <box $type="center" vexpand />
        <box
          $type="end"
          class="End"
          orientation={Gtk.Orientation.VERTICAL}
          spacing={8}
          halign={Gtk.Align.CENTER}
        >
          <GeminiUsage />
          <Clock />
        </box>
      </centerbox>
    </window>
  )
}
