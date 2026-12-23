import type { ComponentProps } from 'react'
import { useStation } from '../store/station'
import { SPONSORS } from './sponsors'
import type { Sponsor } from './sponsors'
import { useSponsorTurn } from './useSponsorTurn'

/** `sponsored` tells search engines that the link is paid. */
function SponsorLink({ sponsor, ...rest }: { sponsor: Sponsor } & ComponentProps<'a'>) {
  return <a href={sponsor.url} target="_blank" rel="sponsored noopener" {...rest} />
}

export function StationSponsor({ sponsor, hold }: { sponsor: Sponsor; hold: ComponentProps<'a'> }) {
  return (
    <SponsorLink
      sponsor={sponsor}
      {...hold}
      className="block truncate pr-2 pb-3 pl-(--inset,0.75rem) text-xs text-dim hover:text-text focus-visible:-outline-offset-2"
    >
      Sponsor: <span className="font-semibold text-text">{sponsor.name}</span>
    </SponsorLink>
  )
}

/** Covers the older half of the resting visualizer; the newest trades stay visible beside it. */
export function OffAirSponsor() {
  return useStation((s) => s.playback === 'stopped') ? <OffAirTurns /> : null
}

function OffAirTurns() {
  const { sponsor, hold } = useSponsorTurn(SPONSORS.offAir)
  if (!sponsor) return null
  if (sponsor.banner) {
    return (
      <SponsorLink
        key={sponsor.name}
        sponsor={sponsor}
        {...hold}
        className="arrive group absolute inset-y-0 left-4 flex max-w-[calc(100%-2rem)] flex-col justify-center gap-1.5 bg-ink md:pr-4 rack:left-6"
      >
        <span className="text-xs text-dim group-hover:text-text">Sponsor</span>
        <img
          src={sponsor.banner}
          alt={[sponsor.name, sponsor.line].filter(Boolean).join('. ')}
          className="h-[calc(100%-1.5rem)] max-h-80 max-w-full self-start object-contain object-left"
        />
      </SponsorLink>
    )
  }
  return (
    <SponsorLink
      key={sponsor.name}
      sponsor={sponsor}
      {...hold}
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

/**
 * Beside the caption in the bottom bar; on phones a line of its own above it, away from the Stop button.
 * Makes way for a caption that asks for an action (a finished recording, missing trades) where the bar is too short for both.
 */
export function OnAirSponsor() {
  return useStation((s) => s.playback === 'playing') ? <OnAirTurns /> : null
}

function OnAirTurns() {
  const { sponsor, hold } = useSponsorTurn(SPONSORS.onAir)
  if (!sponsor) return null
  return (
    <SponsorLink
      key={sponsor.name}
      sponsor={sponsor}
      {...hold}
      className="arrive group flex min-w-0 items-baseline gap-x-1.5 max-md:order-first max-md:py-0.5 md:max-w-56 md:shrink-0 md:flex-col md:border-l md:border-line md:pl-4 rack:mr-4 rack:max-2xl:[:has(button)+&]:hidden"
    >
      <span className="text-xs text-dim group-hover:text-text">Sponsor</span>
      <span className="max-w-full truncate max-md:text-xs max-md:font-semibold md:cond md:pb-0.5 md:text-2xl">{sponsor.name}</span>
    </SponsorLink>
  )
}
