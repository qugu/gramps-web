import {html} from 'lit'

import {GrampsjsViewTreeChartBase} from './GrampsjsViewTreeChartBase.js'
import '../components/GrampsjsEthnicityPieChart.js'

export class GrampsjsViewEthnicityChart extends GrampsjsViewTreeChartBase {
  static get properties() {
    return {
      showAxis: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.nAnc = 0
    this.nDesc = 4
    this._setAnc = false
    this._setDesc = true
    this._setMaxImages = false
    this.showAxis = false
  }

  _resetLevels() {
    this.nDesc = 4
  }

  _getPersonRules(grampsId) {
    // Fetch the person and their descendants
    // Note: Spouses are fetched separately in _fetchData
    return {
      function: 'or',
      rules: [
        {
          name: 'HasIdOf',
          values: [grampsId],
        },
        {
          name: 'IsLessThanNthGenerationDescendantOf',
          values: [grampsId, this.nDesc + 1],
        },
      ],
    }
  }

  async _fetchData(grampsId) {
    this.loading = true
    const rules = this._getPersonRules(grampsId)

    // First fetch: focus person and descendants
    const data = await this.appState.apiGet(
      `/api/people/?rules=${encodeURIComponent(JSON.stringify(rules))}&locale=${
        this.appState.i18n.lang || 'en'
      }&profile=self&extend=event_ref_list,primary_parent_family,family_list&keys=gramps_id,handle,profile,primary_parent_family,family_list,extended,attribute_list`
    )

    if (!('data' in data)) {
      this.loading = false
      this.error = true
      this._errorMessage = data.error
      return
    }

    const allPeople = data.data
    const fetchedHandles = new Set(allPeople.map(p => p.handle))

    // Collect spouse handles that weren't fetched
    const missingSpouseHandles = new Set()
    for (const person of allPeople) {
      const families = person.extended?.families || []
      for (const family of families) {
        const spouseHandle =
          family.father_handle === person.handle
            ? family.mother_handle
            : family.father_handle
        if (spouseHandle && !fetchedHandles.has(spouseHandle)) {
          missingSpouseHandles.add(spouseHandle)
        }
      }
    }

    // Second fetch: missing spouses (fetch each by handle)
    if (missingSpouseHandles.size > 0) {
      const spousePromises = Array.from(missingSpouseHandles).map(handle =>
        this.appState.apiGet(
          `/api/people/${handle}?locale=${
            this.appState.i18n.lang || 'en'
          }&profile=self&keys=gramps_id,handle,profile,attribute_list`
        )
      )
      const spouseResults = await Promise.all(spousePromises)
      for (const result of spouseResults) {
        if ('data' in result && result.data) {
          allPeople.push(result.data)
        }
      }
    }

    this.loading = false
    this.error = false
    this._data = allPeople
  }

  renderChart() {
    return html`
      <grampsjs-ethnicity-pie-chart
        grampsId=${this.grampsId}
        depth=${this.nDesc + 1}
        .data=${this._data}
        .appState="${this.appState}"
        ?showAxis="${this.showAxis}"
        nameDisplayFormat=${this.nameDisplayFormat}
      ></grampsjs-ethnicity-pie-chart>
    `
  }
}

window.customElements.define(
  'grampsjs-view-ethnicity-chart',
  GrampsjsViewEthnicityChart
)
