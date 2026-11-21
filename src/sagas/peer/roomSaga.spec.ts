import { describe, it, expect, vi } from 'vitest'
import { combineReducers, legacy_createStore as createStore } from 'redux'
import { runSaga } from 'redux-saga'
import * as types from '../../constants/ActionTypes'
import rooms from '../../reducers/rooms'
import peers from '../../reducers/peers'
import collection from '../../reducers/collection'
import PeerService from '../../services/PeerService'
import { handleLeaveRoom } from './roomSaga'

const makeStore = () => {
  const store = createStore(combineReducers({ rooms, peers, collection }))
  store.dispatch({ type: types.JOIN_ROOM_SUCCESS, payload: { roomCode: 'abc' } })
  store.dispatch({ type: types.PEER_JOINED, peer: { peerId: 'p1', roomCode: 'abc', username: 'x', isPlaying: false, streaming: false } })
  return store
}

const leave = async (store: ReturnType<typeof makeStore>) => {
  const dispatched: Array<{ type: string }> = []
  await runSaga(
    { dispatch: (a: { type: string }) => { dispatched.push(a); store.dispatch(a) }, getState: store.getState },
    handleLeaveRoom,
    store,
    { type: types.LEAVE_ROOM_REQUESTED, payload: { roomCode: 'abc' } },
  ).toPromise()
  return dispatched.map((a) => a.type)
}

describe('handleLeaveRoom', () => {
  it('disconnects the live room and drops it and its peers from the store', async () => {
    const store = makeStore()
    const service = PeerService.getInstance(store.dispatch, store.getState().collection)
    const roomLeave = vi.fn(async () => undefined)
    service.rooms.set('abc', { room: { leave: roomLeave } } as never)

    const dispatched = await leave(store)

    expect(roomLeave).toHaveBeenCalledOnce()
    expect(service.rooms.has('abc')).toBe(false)
    expect(store.getState().rooms.rooms).toEqual([])
    expect(store.getState().peers.peers.abc).toBeUndefined()
    expect(dispatched).toContain(types.LEAVE_ROOM_SUCCESS)
    expect(dispatched).not.toContain(types.LEAVE_ROOM_FAILED)
  })

  it('drops a room that has no live connection (restored from persisted state)', async () => {
    const store = makeStore()
    const dispatched = await leave(store)
    expect(store.getState().rooms.rooms).toEqual([])
    expect(dispatched).toContain(types.LEAVE_ROOM_SUCCESS)
  })
})
