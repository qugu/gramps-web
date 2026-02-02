import {html, css} from 'lit'

import {
  EthnicityPieTreeChart,
  buildTreeWithEthnicity,
  serializeEthnicity,
} from '../charts/EthnicityPieTreeChart.js'
import {GrampsjsChartBase} from './GrampsjsChartBase.js'
import {getPersonByGrampsId, getPerson} from '../charts/util.js'

const MAX_SAVE_DEPTH = 10

class GrampsjsEthnicityPieChart extends GrampsjsChartBase {
  static get styles() {
    return [
      super.styles,
      css`
        svg a {
          text-decoration: none !important;
        }
      `,
    ]
  }

  static get properties() {
    return {
      grampsId: {type: String},
      depth: {type: Number},
      showAxis: {type: Boolean},
      nameDisplayFormat: {type: String},
    }
  }

  constructor() {
    super()
    this.grampsId = ''
    this.depth = 5
    this.showAxis = false
    this._saveQueue = [] // Queue of saves to process sequentially
    this._isSaving = false // Whether we're currently processing the queue
    this._savedHandles = new Set() // Track already-saved handles to avoid duplicates
  }

  // Build a descendant tree with spouse info for ethnicity calculation
  _getDescendantTreeWithSpouse(data, handle, depth, i = 0, label = 'p') {
    if (depth === 0) {
      return {}
    }
    const person = getPerson(data, handle)
    const tree = {
      name_given: person?.profile ? person?.profile?.name_given : null,
      name_surname: person?.profile ? person?.profile?.name_surname : null,
      id: label,
      depth: i,
      person,
    }
    if (depth === 1) {
      return tree
    }
    // Get children from all families (API returns extended.families)
    const families = person?.extended?.families || []
    tree.children = []

    for (const family of families) {
      // Get spouse handle from the family
      const spouseHandle =
        family.father_handle === handle
          ? family.mother_handle
          : family.father_handle
      const spouse = spouseHandle ? getPerson(data, spouseHandle) : null

      // Get children from this family
      const childHandles =
        (family.child_ref_list || [])
          .filter(childRef => childRef.frel === 'Birth')
          .map(cref => cref.ref) || []

      for (let childIdx = 0; childIdx < childHandles.length; childIdx += 1) {
        const childTree = this._getDescendantTreeWithSpouse(
          data,
          childHandles[childIdx],
          depth - 1,
          i + 1,
          `${label}c${childIdx}`
        )
        // Attach both parents to the child node for ethnicity calculation
        childTree.parents = [person, spouse]
        tree.children.push(childTree)
      }
    }

    return tree
  }

  // Queue a save operation (to avoid SQLite concurrency issues)
  _queueSave(handle, ethnicityObj) {
    // Skip if already queued or saved
    if (this._savedHandles.has(handle)) return
    this._savedHandles.add(handle)

    this._saveQueue.push({handle, ethnicityObj})
    this._processQueue()
  }

  // Process saves one at a time
  async _processQueue() {
    if (this._isSaving || this._saveQueue.length === 0) return
    this._isSaving = true

    while (this._saveQueue.length > 0) {
      const {handle, ethnicityObj} = this._saveQueue.shift()
      try {
        // eslint-disable-next-line no-await-in-loop
        await this._saveCalculatedEthnicity(handle, ethnicityObj)
      } catch (e) {
        // Silently ignore errors - this is a background optimization
      }
    }

    this._isSaving = false
  }

  // Save calculated ethnicity to a person's attribute_list
  async _saveCalculatedEthnicity(handle, ethnicityObj) {
    // Fetch current person data
    const res = await this.appState.apiGet(`/api/people/${handle}`)
    if (!res.data) return

    const {extended, profile, ...person} = res.data

    // Check if has explicit Ethnicity - don't save if so
    const hasExplicit = person.attribute_list?.some(a => {
      const type = (typeof a.type === 'string' ? a.type : a.type?.string) || ''
      return type.toLowerCase() === 'ethnicity'
    })
    if (hasExplicit) return

    // Serialize ethnicity
    const value = serializeEthnicity(ethnicityObj)
    if (!value) return // Don't save if empty (all unknown)

    // Check if calculatedEthnicity already exists with same value
    const attrs = person.attribute_list || []
    const existingIdx = attrs.findIndex(a => {
      const type = (typeof a.type === 'string' ? a.type : a.type?.string) || ''
      return type.toLowerCase() === 'calculatedethnicity'
    })

    if (existingIdx >= 0 && attrs[existingIdx].value === value) {
      return // Already has correct value
    }

    // Update or add calculatedEthnicity attribute
    const newAttr = {_class: 'Attribute', type: 'calculatedEthnicity', value}
    const newAttrs = [...attrs]
    if (existingIdx >= 0) {
      newAttrs[existingIdx] = newAttr
    } else {
      newAttrs.push(newAttr)
    }

    // PUT back to API
    await this.appState.apiPut(`/api/people/${handle}`, {
      ...person,
      attribute_list: newAttrs,
    })
  }

  // Traverse tree and queue saves for calculated ethnicity
  _traverseAndSave(node, depth = 0) {
    if (depth > MAX_SAVE_DEPTH) return

    // Queue save if node has calculated ethnicity (not explicit)
    if (node.ethnicity && !node._hasExplicitEthnicity && node.person?.handle) {
      this._queueSave(node.person.handle, node.ethnicity)
    }

    // Recurse to children
    if (node.children) {
      for (const child of node.children) {
        this._traverseAndSave(child, depth + 1)
      }
    }
  }

  renderChart() {
    if (this.data.length === 0 || !this.grampsId) {
      return ''
    }
    const {handle} = getPersonByGrampsId(this.data, this.grampsId)
    if (!handle) {
      return ''
    }
    const data = this._getDescendantTreeWithSpouse(
      this.data,
      handle,
      this.depth
    )

    // Build tree with ethnicity calculation
    const dataWithEthnicity = buildTreeWithEthnicity(data, true)

    // Silently save calculated ethnicity in the background (limited to MAX_SAVE_DEPTH generations)
    this._traverseAndSave(dataWithEthnicity)

    const pieRadius = 55
    return html`
      ${EthnicityPieTreeChart(data, {
        depth: this.depth,
        pieRadius,
        showAxis: this.showAxis,
        bboxWidth: this.containerWidth,
        bboxHeight: this.containerHeight,
        nameDisplayFormat: this.nameDisplayFormat,
        strings: this.appState?.i18n?.strings || {},
        isDescendantTree: true,
      })}
    `
  }
}

window.customElements.define(
  'grampsjs-ethnicity-pie-chart',
  GrampsjsEthnicityPieChart
)
