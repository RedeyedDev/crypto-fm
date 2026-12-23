import type { KeyboardEvent } from 'react'

const MOVES: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/** Arrow keys for a `radiogroup` made of buttons: focus and selection move together. */
export function handleRadioKeys(event: KeyboardEvent<HTMLElement>): void {
  const move = MOVES[event.key]
  if (!move) return
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')]
  const current = radios.findIndex((radio) => radio === document.activeElement)
  if (current < 0) return
  event.preventDefault()
  const next = radios[(current + move + radios.length) % radios.length]
  next.focus()
  next.click()
}
