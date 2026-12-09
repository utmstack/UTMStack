declare module 'virtual:liveops-rule-fields' {
  const fields: Record<string, string[]>
  export const targetIsAdversary: ReadonlySet<string>
  export default fields
}
