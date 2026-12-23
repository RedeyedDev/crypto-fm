import type { AssetId } from '../types'

/** Rolling windows: `fast` reacts, `medium` sets the mood, `slow` gives it context. */
export const SENTIMENT_WINDOWS = ['fast', 'medium', 'slow'] as const
export type SentimentWindow = (typeof SENTIMENT_WINDOWS)[number]

export interface SentimentReading {
  /** Selling (-100) to buying (+100) pressure. Fades in from 0 while `confidence` builds up. */
  mood: number
  /** Market intensity, 0..100, whatever the direction. Fades in from 50, a normal market. */
  energy: number
  /** Share of the data this window needs before it is trusted, 0..1. */
  confidence: number
}

/**
 * none        – this venue or mode has no order book feed
 * syncing     – connecting, or rebuilding the book after a gap
 * live        – synchronized and fresh
 * stale       – synchronized once, but no update for a while
 * unavailable – repeated failures; still being retried
 */
export type BookState = 'none' | 'syncing' | 'live' | 'stale' | 'unavailable'

/** What an order book feed reports for one asset. */
export interface BookReading {
  asset: AssetId
  state: 'syncing' | 'live' | 'unavailable'
  /** Displayed bids against asks near the mid price, -1..1. Null unless live. */
  imbalance: number | null
}

/** The normalized inputs of the medium window, -1..1. Null when a signal is missing. */
export interface MoodSignals {
  trades: number | null
  momentum: number | null
  book: number | null
}

export interface AssetSentiment {
  asset: AssetId
  /** False while the asset has no fresh trades. It is then left out of the global mood. */
  available: boolean
  windows: Record<SentimentWindow, SentimentReading>
  signals: MoodSignals
  book: BookState
}

export interface MarketSentiment {
  /** Market Mood, -100..100: the medium window. */
  mood: number
  /** Market Energy, 0..100: medium window with a share of the fast one. */
  energy: number
  windows: Record<SentimentWindow, SentimentReading>
  assets: Record<AssetId, AssetSentiment>
  /** Share of the total asset weight that has fresh trades, 0..1. */
  coverage: number
}
