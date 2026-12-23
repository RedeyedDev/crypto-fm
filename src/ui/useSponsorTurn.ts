import { useEffect, useState } from 'react'
import { isRunning, TURN_SECONDS } from './sponsors'
import type { Sponsor } from './sponsors'
import { useRotation } from './useRotation'

const utcDay = () => new Date().toISOString().slice(0, 10)

/** The current UTC day. Follows midnight, because a radio stays open for days. */
function useToday(): string {
  const [today, setToday] = useState(utcDay)
  useEffect(() => {
    const timer = setInterval(() => setToday(utcDay()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return today
}

/** Whose turn it is in a slot, among the sponsors whose booking includes today. */
export function useSponsorTurn(booked: readonly Sponsor[] = []) {
  const today = useToday()
  const { item, hold } = useRotation(
    booked.filter((sponsor) => isRunning(sponsor, today)),
    TURN_SECONDS,
  )
  return { sponsor: item, hold }
}
