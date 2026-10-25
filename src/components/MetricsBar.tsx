/** Compact repository metrics, computed from the fixture at runtime. */

import type { RepositoryMetrics } from '../graph/metrics'

interface MetricsBarProps {
  metrics: RepositoryMetrics
}

export function MetricsBar({ metrics }: MetricsBarProps) {
  const chips: Array<{ label: string; value: number | string; testId: string }> = [
    { label: 'modules', value: metrics.modules, testId: 'metric-modules' },
    { label: 'imports', value: metrics.imports, testId: 'metric-imports' },
    { label: 'groups', value: metrics.groups, testId: 'metric-groups' },
    { label: 'in cycles', value: metrics.cyclicModules, testId: 'metric-cycles' },
    { label: 'unresolved', value: metrics.unresolved, testId: 'metric-unresolved' },
  ]
  return (
    <div className="metrics-bar" data-testid="metrics-bar" aria-label="Repository metrics">
      {chips.map((chip) => (
        <span className="metric-chip" key={chip.label} data-testid={chip.testId}>
          <strong>{chip.value}</strong> {chip.label}
        </span>
      ))}
    </div>
  )
}
