import { createContext, useContext } from 'react'
import { api } from './model'

// Each open dashboard is bound to a single account or an explicit desktop-only library.
export function createFeed(computer: boolean, view: string, lite = false, toggleLite?: () => void) {
  const prefix = computer ? 'computer/' : ''
  const url = (resource: string) => '/api/' + prefix + resource
  return {
    view,
    computer,
    lite,
    toggleLite,
    url,
    imageUrl: (id: string, size: 'large' | 'cover' | 'tile' = 'cover') => {
      const quality = lite ? (size === 'large' ? 'cover' : 'tile') : size
      return url('image/' + id) + '?' + quality + '=1'
    },
    api: <T>(resource: string, body?: object, signal?: AbortSignal) =>
      api<T>(prefix + resource, body, signal, view),
  }
}

export const FeedContext = createContext(createFeed(false, ''))
export const useFeed = () => useContext(FeedContext)
