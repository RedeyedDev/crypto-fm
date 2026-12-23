import type { ReactNode } from 'react'
import type { Sponsor } from './sponsors'

/** `sponsored` tells search engines that the link is paid. */
function SponsorLink({ sponsor, className, children }: { sponsor: Sponsor; className: string; children: ReactNode }) {
  return (
    <a href={sponsor.url} target="_blank" rel="sponsored noopener" className={className}>
      {children}
    </a>
  )
}

export function StationSponsor({ sponsor }: { sponsor: Sponsor }) {
  return (
    <SponsorLink
      sponsor={sponsor}
      className="block truncate pr-2 pb-3 pl-(--inset,0.75rem) text-xs text-dim hover:text-text focus-visible:-outline-offset-2"
    >
      Sponsor: <span className="font-semibold text-text">{sponsor.name}</span>
    </SponsorLink>
  )
}

/** Covers the older half of the resting visualizer; the newest trades stay visible beside it. */
export function OffAirSponsor({ sponsor }: { sponsor: Sponsor }) {
  return (
    <SponsorLink
      sponsor={sponsor}
      className="arrive group absolute inset-y-0 left-4 flex w-1/2 flex-col justify-center gap-2 bg-ink pr-4 md:w-96 rack:left-6"
    >
      <span className="text-xs text-dim">Sponsor</span>
      {sponsor.logo ? (
        <img src={sponsor.logo} alt={sponsor.name} className="max-h-20 max-w-full self-start" />
      ) : (
        <span className="cond text-3xl md:text-6xl">{sponsor.name}</span>
      )}
      {sponsor.line && <span className="text-dim group-hover:text-text">{sponsor.line}</span>}
    </SponsorLink>
  )
}
