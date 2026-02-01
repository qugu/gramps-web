import {html, css} from 'lit'

import {EthnicityPieTreeChart} from '../charts/EthnicityPieTreeChart.js'
import {GrampsjsChartBase} from './GrampsjsChartBase.js'
import {getPersonByGrampsId, getTree} from '../charts/util.js'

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
  }

  renderChart() {
    if (this.data.length === 0 || !this.grampsId) {
      return ''
    }
    const {handle} = getPersonByGrampsId(this.data, this.grampsId)
    if (!handle) {
      return ''
    }
    const data = getTree(this.data, handle, this.depth)
    const pieRadius = 40
    return html`
      ${EthnicityPieTreeChart(data, {
        depth: this.depth,
        pieRadius,
        showAxis: this.showAxis,
        bboxWidth: this.containerWidth,
        bboxHeight: this.containerHeight,
        nameDisplayFormat: this.nameDisplayFormat,
        strings: this.appState?.i18n?.strings || {},
      })}
    `
  }
}

window.customElements.define(
  'grampsjs-ethnicity-pie-chart',
  GrampsjsEthnicityPieChart
)
