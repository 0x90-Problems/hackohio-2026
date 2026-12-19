import assert from "node:assert/strict"
import test from "node:test"

import { keepYes } from "./service-check.ts"

test("a no is asked again; a yes is kept", async () => {
  const answers = [false, true, false]
  let asks = 0
  const enabled = keepYes(async () => answers[asks++])
  assert.equal(await enabled(), false)
  assert.equal(await enabled(), true)
  assert.equal(await enabled(), true)
  assert.equal(asks, 2)
})

test("a failed check reads as off and is asked again", async () => {
  let asks = 0
  const enabled = keepYes(async () => {
    asks += 1
    if (asks === 1) throw new Error("network")
    return true
  })
  assert.equal(await enabled(), false)
  assert.equal(await enabled(), true)
})

test("asks at the same moment share one request", async () => {
  let asks = 0
  const enabled = keepYes(async () => {
    asks += 1
    return true
  })
  assert.deepEqual(await Promise.all([enabled(), enabled(), enabled()]), [true, true, true])
  assert.equal(asks, 1)
})
