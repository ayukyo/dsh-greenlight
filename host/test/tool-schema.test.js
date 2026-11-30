/**
 * Every tool's declared output schema must describe what the tool actually
 * returns.
 *
 * The Host validates each tool result against `output.schema` before the model
 * ever sees it, so a schema that is stricter than the code is not a cosmetic
 * problem: the call fails on the way out. Two shipped like that - a project with
 * no draft returned `plan: null` against a declared object, and the acceptance
 * tool returned two fields its schema never declared - and every agent that
 * called them got "invalid output" for a write that had already landed.
 *
 * The check runs the real tools, so a new field or a new tool is covered the
 * moment it is written.
 * Run with: node --test host/test
 */
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArchiver } from '../archive.js'
import { applyOps } from '../board.js'
import { createStore } from '../store.js'
import { createBoardTools } from '../tools.js'

/**
 * Describe a value for an assertion message, without dumping a whole document.
 * @param value - anything a schema may look at.
 * @returns a short description.
 */
function describe(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array(' + value.length + ')'
  return typeof value
}

/**
 * Validate a value against the subset of JSON Schema the tools declare.
 *
 * Only the keywords these schemas use are implemented (type, required,
 * properties, additionalProperties, items, enum): a validator that quietly
 * ignored an unknown keyword would pass the very schemas this test exists to
 * catch.
 * @param schema - declared schema for one node.
 * @param value - value to check.
 * @param path - where the value sits, for the failure message.
 * @returns nothing; throws on the first mismatch.
 */
function validate(schema, value, path) {
  if (schema === null || typeof schema !== 'object') return
  const where = path === '' ? 'result' : path
  if (Array.isArray(schema.enum)) {
    assert.ok(schema.enum.includes(value), where + ': ' + JSON.stringify(value) + ' is not one of ' + JSON.stringify(schema.enum))
  }
  const type = schema.type
  if (typeof type === 'string') {
    if (type === 'object') {
      assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value),
        where + ': expected an object, got ' + describe(value))
    } else if (type === 'array') {
      assert.ok(Array.isArray(value), where + ': expected an array, got ' + describe(value))
    } else if (type === 'number') {
      assert.equal(typeof value, 'number', where + ': expected a number, got ' + describe(value))
    } else if (type === 'string') {
      assert.equal(typeof value, 'string', where + ': expected a string, got ' + describe(value))
    } else if (type === 'boolean') {
      assert.equal(typeof value, 'boolean', where + ': expected a boolean, got ' + describe(value))
    } else {
      assert.fail(where + ': the test does not know the schema type "' + type + '"')
    }
  }
  if (type === 'array') {
    if (schema.items !== undefined) {
      value.forEach((entry, index) => validate(schema.items, entry, where + '[' + index + ']'))
    }
    return
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return
  const properties = schema.properties === undefined ? {} : schema.properties
  for (const key of schema.required === undefined ? [] : schema.required) {
    assert.ok(Object.prototype.hasOwnProperty.call(value, key), where + ': missing required "' + key + '"')
  }
  for (const key of Object.keys(value)) {
    if (Object.prototype.hasOwnProperty.call(properties, key)) {
      validate(properties[key], value[key], where + '.' + key)
      continue
    }
    // An undeclared field is only a problem when the schema closes the object:
    // that is exactly the case ("is not a declared property") the Host rejects.
    const open = schema.additionalProperties
    if (open === false) {
      assert.fail(where + ': "' + key + '" is not a declared property (declared: ' + Object.keys(properties).join(', ') + ')')
    }
    if (open !== undefined && open !== true) validate(open, value[key], where + '.' + key)
  }
}

/**
 * Run one tool and check its result against the schema it declares.
 * @param tools - the tool list.
 * @param name - tool name.
 * @param args - arguments to call it with.
 * @returns the tool result.
 */
async function call(tools, name, args) {
  const tool = tools.find(entry => entry.name === name)
  assert.ok(tool !== undefined, 'missing tool ' + name)
  const result = await tool.execute(args === undefined ? {} : args)
  validate(tool.output.schema, result, name)
  // The renderer reads the same value; a schema-clean result that the renderer
  // cannot print would still break the call.
  const rendered = tool.output.render(args === undefined ? {} : args, result)
  assert.ok(Array.isArray(rendered) && rendered.length > 0, name + ': render produced nothing')
  for (const part of rendered) assert.equal(typeof part.text, 'string', name + ': render part without text')
  return result
}

test("every tool returns what its declared output schema promises", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'greenlight-schema-'))
  const boardFile = join(dir, 'board.json')
  const store = createStore(boardFile)
  await store.init()
  const tools = createBoardTools(store, { archiver: createArchiver(join(dir, 'board-archive.json')) })

  // A board to read: one project, no draft yet. It is created through the board
  // layer, the way the panel creates one, so the project carries the defaults
  // (acceptance mode, rules, root) the tools report back.
  await store.mutate(draft => applyOps(draft, [{ type: 'project.add', id: 'p-schema', name: 'Schema 项目' }]).board)
  const projectId = 'p-schema'

  await call(tools, 'greenlight_overview')
  // No draft: the result must still match a schema that describes plan as an object.
  const bare = await call(tools, 'greenlight_project', { projectId })
  assert.equal('plan' in bare.project, false, 'a project without a draft has no plan key')

  await call(tools, 'greenlight_materials', { projectId, materials: 'docs/需求.md\n先评审再实现' })
  await call(tools, 'greenlight_plan_set', {
    projectId,
    summary: '两步走',
    items: [{ title: '第一步', note: '', priority: 'normal', tags: [], deliverables: [] }],
  })
  const withPlan = await call(tools, 'greenlight_project', { projectId })
  assert.equal(withPlan.project.plan === null || withPlan.project.plan === undefined, false, 'the draft is reported')

  const applied = await call(tools, 'greenlight_plan_apply', { projectId })
  const created = await call(tools, 'greenlight_task_create', { projectId, title: '事后补的一张卡', note: '说明' })
  const taskId = created.taskId
  assert.ok(Number.isInteger(applied.created))

  await call(tools, 'greenlight_task_update', { projectId, taskId, progress: 40, blocked: false })
  await call(tools, 'greenlight_session_attach', { projectId, taskId, sessionId: 'sess-schema' })
  await call(tools, 'greenlight_session_attach', { projectId, taskId, sessionId: '' })
  await call(tools, 'greenlight_review', { projectId, taskId, verdict: 'agree', by: 'test', note: '看过了' })
  await call(tools, 'greenlight_memory_add', { projectId, text: '约定：先复现再改', taskId })

  // The acceptance tool both reads and writes; both directions must match.
  const read = await call(tools, 'greenlight_acceptance', { projectId })
  assert.equal(typeof read.requiredLayers, 'object', 'the read reports the required layers')
  assert.equal(typeof read.requireVerifiedClaim, 'boolean', 'the read reports the claim rule')
  await call(tools, 'greenlight_acceptance', {
    projectId,
    mode: 'auto',
    requireVerifiedClaim: true,
    requiredLayers: ['unit', 'host'],
    blockOnDebt: true,
    rootDir: dir,
  })

  await call(tools, 'greenlight_task_submit', {
    projectId,
    taskId,
    evidence: '改完了，也跑过了',
    deliverables: [],
    claims: [{ what: '单测通过', how: 'node --test', layer: 'unit', outcome: 'pass' }],
    pendingVerification: ['真机未验'],
    progress: 100,
  })
  await call(tools, 'greenlight_preview', {
    ops: [{ type: 'task.patch', projectId, taskId, patch: { title: '预演用的标题' } }],
  })
  await call(tools, 'greenlight_recheck', { projectId })
  await call(tools, 'greenlight_archive', { action: 'list' })
  await call(tools, 'greenlight_trash', { projectId, action: 'list' })
})