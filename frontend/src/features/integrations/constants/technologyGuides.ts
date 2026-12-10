import type { TechnologyEntry } from '../types'
import { TECHNOLOGIES } from './technologyCatalog'

// The application guide ships with v12 independently of the generated vendor catalog.
export const TECHNOLOGY_GUIDES: TechnologyEntry[] = [
  {
    id: "custom-application",
    name: "Custom application logging",
    vendor: "UTMStack",
    channel: "application-json",
    format: "json",
    category: "application",
    note: "Send JSON events from your application's backend to the HTTPS ingest service, use a local Forwarder, or write to the operating system log collected by a host agent. Select one path per event stream.",
    docs: "https://github.com/utmstack/UTMStack/blob/release/v12.0.5/log-input/ingest/http.go",
  },
  ...TECHNOLOGIES,
]
