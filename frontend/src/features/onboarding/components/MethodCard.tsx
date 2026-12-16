export function MethodCard({
  active,
  icon,
  title,
  desc,
  disabled,
  onClick,
}: {
  active: boolean
  icon: React.ReactNode
  title: string
  desc: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        'flex flex-col items-start gap-1 rounded-md border p-3 text-left transition-colors',
        active ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/40',
        disabled ? 'cursor-not-allowed opacity-50' : '',
      ].join(' ')}
    >
      <span className="flex items-center gap-2 text-sm font-medium">
        {icon}
        {title}
      </span>
      <span className="text-[11px] text-muted-foreground">{desc}</span>
    </button>
  )
}