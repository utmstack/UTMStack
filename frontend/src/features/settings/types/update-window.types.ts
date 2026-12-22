export interface MaintenanceWindow {
  id: string
  weekday: number
  startTime: number
  endTime: number
  createdDate: string
  modifiedDate: string
}

export interface MaintenanceWindowInput {
  weekday: number
  startTime: number
  endTime: number
}
