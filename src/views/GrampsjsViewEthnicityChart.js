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
    // Fetch the person, their descendants, and all spouses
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
        {
          name: 'IsSpouseOfFilterMatch',
          values: [
            JSON.stringify({
              function: 'or',
              rules: [
                {name: 'HasIdOf', values: [grampsId]},
                {
                  name: 'IsLessThanNthGenerationDescendantOf',
                  values: [grampsId, this.nDesc + 1],
                },
              ],
            }),
          ],
        },
      ],
    }
  }

  async _fetchData(grampsId) {
    this.loading = true
    const rules = this._getPersonRules(grampsId)
    const data = await this.appState.apiGet(
      `/api/people/?rules=${encodeURIComponent(JSON.stringify(rules))}&locale=${
        this.appState.i18n.lang || 'en'
      }&profile=self&extend=event_ref_list,primary_parent_family,family_list&keys=gramps_id,handle,profile,primary_parent_family,family_list,extended,attribute_list`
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
