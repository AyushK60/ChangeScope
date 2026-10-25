/** Directional legend: what edges mean and what size encodes. Never a risk claim. */

import { PALETTE } from '../theme'

export function Legend() {
  return (
    <div className="legend" data-testid="legend">
      <div className="legend-title">Direction</div>
      <div className="legend-row">
        <span className="legend-swatch" style={{ background: PALETTE.edgeOutgoing }} />
        <span>
          A <strong>imports</strong> B — what the focus module uses
        </span>
      </div>
      <div className="legend-row">
        <span className="legend-swatch" style={{ background: PALETTE.edgeIncoming }} />
        <span>
          B <strong>is imported by</strong> A — candidate impact of a change
        </span>
      </div>
      <div className="legend-row">
        <span className="legend-swatch" style={{ background: PALETTE.edgeDefault }} />
        <span>other edges in view</span>
      </div>
      <div className="legend-row">
        <span className="legend-swatch" style={{ background: PALETTE.external }} />
        <span>boundary module (other group)</span>
      </div>
      <div className="legend-note">
        Edge <code>A → B</code> always means <strong>A depends on B</strong>. Bigger node = more direct
        imports + importers — a size metric, not a risk score.
      </div>
    </div>
  )
}
