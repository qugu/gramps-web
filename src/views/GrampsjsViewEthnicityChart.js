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
    this.nAnc = 4
    this.nDesc = 0
    this._setAnc = true
    this._setDesc = false
    this._setMaxImages = false
    this.showAxis = false
  }

  _resetLevels() {
    this.nAnc = 4
  }

  _getPersonRules(grampsId) {
    // Only fetch ancestors for ethnicity chart
    return {
      function: 'or',
      rules: [
        {
          name: 'IsLessThanNthGenerationAncestorOf',
          values: [grampsId, this.nAnc + 1],
        },
      ],
    }
  }

  async _fetchData(grampsId) {
    this.loading = true
    const rules = this._getPersonRules(grampsId)
    // Include attribute_list in the extend parameter to get ethnicity data
    const data = await this.appState.apiGet(
      `/api/people/?rules=${encodeURIComponent(JSON.stringify(rules))}&locale=${
        this.appState.i18n.lang || 'en'
      }&profile=self&extend=event_ref_list,primary_parent_family,family_list,attribute_list`
    )
    this.loading = false
    if ('data' in data) {
      this.error = false
      this._data = data.data
    } else if ('error' in data) {
      this.error = true
      this._errorMessage = data.error
    }
  }

  renderChart() {
    return html`
      <grampsjs-ethnicity-pie-chart
        grampsId=${this.grampsId}
        depth=${this.nAnc + 1}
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
