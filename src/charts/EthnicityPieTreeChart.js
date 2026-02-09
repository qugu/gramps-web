import {min, max} from 'd3-array'
import {create, select} from 'd3-selection'
import {hierarchy, tree} from 'd3-hierarchy'
import {curveBumpX, link, pie as d3pie, arc as d3arc} from 'd3-shape'
import {zoom} from 'd3-zoom'
import {schemeTableau10} from 'd3-scale-chromatic'
import {scaleOrdinal} from 'd3-scale'
import {chartNameDisplayFormat} from '../util.js'

// Helper to get attributes by type (case-insensitive)
function getAttributesByType(person, attrType) {
  return (
    person?.attribute_list?.filter(a => {
      const type = (typeof a.type === 'string' ? a.type : a.type?.string) || ''
      return type.toLowerCase() === attrType.toLowerCase()
    }) || []
  )
}

// Parse a single ethnicity entry like "German:50" or "German"
function parseEthnicityEntry(entry) {
  const trimmed = entry.trim()
  if (!trimmed) return null

  const colonIndex = trimmed.lastIndexOf(':')
  if (colonIndex > 0) {
    const ethnicity = trimmed.substring(0, colonIndex).trim()
    const numStr = trimmed.substring(colonIndex + 1).trim()
    const percentage = numStr ? Number(numStr) : null
    if (ethnicity && percentage !== null && !Number.isNaN(percentage)) {
      return {ethnicity, percentage}
    }
    if (ethnicity) {
      return {ethnicity, percentage: null}
    }
  }
  return {ethnicity: trimmed, percentage: null}
}

// Parse ethnicity attributes into an object
// Supports formats:
//   - Single: "German:50" or "German"
//   - Comma-separated: "German:50,American:25" (from calculatedEthnicity)
function parseEthnicityAttrs(attrs) {
  const result = {}
  let totalSpecified = 0
  const unspecified = []

  for (const attr of attrs) {
    const value = attr.value?.trim() || ''

    // Split by comma to handle "German:50,American:25" format
    const entries = value.includes(',') ? value.split(',') : [value]

    for (const entry of entries) {
      const parsed = parseEthnicityEntry(entry)
      // eslint-disable-next-line no-continue
      if (!parsed || !parsed.ethnicity) continue

      if (parsed.percentage !== null) {
        result[parsed.ethnicity] =
          (result[parsed.ethnicity] || 0) + parsed.percentage
        totalSpecified += parsed.percentage
      } else {
        unspecified.push(parsed.ethnicity)
      }
    }
  }

  // Check for error: sum > 100
  if (totalSpecified > 100) {
    return {unknown: 100}
  }

  // Distribute remaining to unspecified ethnicities
  const remaining = 100 - totalSpecified
  if (unspecified.length > 0) {
    const share = remaining / unspecified.length
    for (const eth of unspecified) {
      result[eth] = (result[eth] || 0) + share
    }
  } else if (remaining > 0) {
    // Add unknown for the remainder
    result.unknown = remaining
  }

  return result
}

// Extract ethnicity data from person's attribute_list
// Priority: explicit Ethnicity > calculatedEthnicity
// Returns {ethnicity: {...}, isExplicit: boolean} or null
export function getEthnicityFromPerson(person, returnMetadata = false) {
  // 1. Check explicit Ethnicity first (human-set)
  const explicitAttrs = getAttributesByType(person, 'Ethnicity')
  if (explicitAttrs.length > 0) {
    const result = parseEthnicityAttrs(explicitAttrs)
    if (returnMetadata) {
      return {ethnicity: result, isExplicit: true}
    }
    return result
  }

  // 2. Check calculatedEthnicity (auto-saved fallback)
  const calculatedAttrs = getAttributesByType(person, 'calculatedEthnicity')
  if (calculatedAttrs.length > 0) {
    const result = parseEthnicityAttrs(calculatedAttrs)
    if (returnMetadata) {
      return {ethnicity: result, isExplicit: false}
    }
    return result
  }

  return null
}

// Serialize ethnicity object to string format for saving
// {German: 50, American: 25} → "German:50,American:25"
export function serializeEthnicity(ethnicityObj) {
  if (!ethnicityObj) return ''
  return Object.entries(ethnicityObj)
    .filter(([k, v]) => k !== 'unknown' && v > 0)
    .map(([k, v]) => `${k}:${Math.round(v * 100) / 100}`)
    .join(',')
}

// Calculate ethnicity for a node in ANCESTOR tree (recursive, going UP)
function calculateEthnicityAncestor(node) {
  // Check if person has ethnicity attribute (explicit or calculated)
  const existing = getEthnicityFromPerson(node.person)
  if (existing) return existing

  // If no children (no parents in tree), return 100% unknown
  if (!node.children || node.children.length === 0) {
    return {unknown: 100}
  }

  // Get father and mother ethnicity (children[0] = father, children[1] = mother)
  const fatherEth =
    node.children[0] && Object.keys(node.children[0]).length > 0
      ? calculateEthnicityAncestor(node.children[0])
      : {unknown: 100}

  const motherEth =
    node.children[1] && Object.keys(node.children[1]).length > 0
      ? calculateEthnicityAncestor(node.children[1])
      : {unknown: 100}

  // Combine 50% from each parent
  const combined = {}
  for (const [key, value] of Object.entries(fatherEth)) {
    combined[key] = (combined[key] || 0) + value * 0.5
  }
  for (const [key, value] of Object.entries(motherEth)) {
    combined[key] = (combined[key] || 0) + value * 0.5
  }

  return combined
}

// Calculate ethnicity for a node in DESCENDANT tree (going DOWN)
// Each child inherits 50% from each parent
function calculateEthnicityDescendant(node, parentEthnicities = null) {
  let ethnicity
  let hasExplicitEthnicity = false

  // Check if person has EXPLICIT ethnicity attribute (human-set)
  // Note: We only use explicit ethnicity here, not calculatedEthnicity,
  // because we want to recalculate from parents to pick up any changes
  const explicitAttrs = getAttributesByType(node.person, 'Ethnicity')
  if (explicitAttrs.length > 0) {
    ethnicity = parseEthnicityAttrs(explicitAttrs)
    hasExplicitEthnicity = true
  } else if (node.parents && node.parents.length > 0) {
    // Calculate from parents (attached to node by tree builder)
    const parent1 = node.parents[0]
    const parent2 = node.parents[1]

    const parent1Eth = parent1?.ethnicity ||
      getEthnicityFromPerson(parent1) || {unknown: 100}
    const parent2Eth = parent2?.ethnicity ||
      getEthnicityFromPerson(parent2) || {unknown: 100}

    // Combine 50% from each parent
    ethnicity = {}
    for (const [key, value] of Object.entries(parent1Eth)) {
      ethnicity[key] = (ethnicity[key] || 0) + value * 0.5
    }
    for (const [key, value] of Object.entries(parent2Eth)) {
      ethnicity[key] = (ethnicity[key] || 0) + value * 0.5
    }
  } else if (parentEthnicities) {
    // Use passed parent ethnicities
    ethnicity = parentEthnicities
  } else {
    // No parents available - check for saved calculatedEthnicity as fallback
    const calculatedAttrs = getAttributesByType(
      node.person,
      'calculatedEthnicity'
    )
    if (calculatedAttrs.length > 0) {
      ethnicity = parseEthnicityAttrs(calculatedAttrs)
    } else {
      // No data at all - unknown
      ethnicity = {unknown: 100}
    }
  }

  // Store calculated ethnicity on node
  // eslint-disable-next-line no-param-reassign
  node.ethnicity = ethnicity
  // eslint-disable-next-line no-param-reassign
  node._hasExplicitEthnicity = hasExplicitEthnicity

  // Recursively calculate for children
  if (node.children) {
    for (const child of node.children) {
      calculateEthnicityDescendant(child)
    }
  }

  return ethnicity
}

// Build tree with computed ethnicity at each node
export function buildTreeWithEthnicity(data, isDescendantTree = false) {
  if (isDescendantTree) {
    // For descendant tree, calculate ethnicity going DOWN from root
    calculateEthnicityDescendant(data)
    return data
  }

  // For ancestor tree, calculate ethnicity going UP from leaves
  function processNode(node) {
    if (!node || Object.keys(node).length === 0) return node

    const ethnicity = calculateEthnicityAncestor(node)
    const result = {...node, ethnicity}

    if (node.children) {
      result.children = node.children.map(child => processNode(child))
    }

    return result
  }

  return processNode(data)
}

// Collect all unique ethnicities in the tree
function collectEthnicities(node, set = new Set()) {
  if (node.ethnicity) {
    Object.keys(node.ethnicity).forEach(e => set.add(e))
  }
  if (node.children) {
    node.children.forEach(child => collectEthnicities(child, set))
  }
  return set
}

// Returns the total depth of the tree
function countDepthOfTree(treeData) {
  if (treeData == null || Object.keys(treeData).length === 0) {
    return 0
  }
  return (
    1 +
    Math.max(
      countDepthOfTree(treeData?.children?.[0]),
      countDepthOfTree(treeData?.children?.[1])
    )
  )
}

function getMinMaxX(descendants) {
  const xValues = descendants.map(d => d.x)
  const maxX = max(xValues)
  const minX = min(xValues)
  return [minX, maxX]
}

// Create a single pie chart node
function createPieNode(
  g,
  ethnicityData,
  {
    radius = 40,
    showAxis = false,
    axisStep = 25,
    person = null,
    nameDisplayFormat = chartNameDisplayFormat.surnameThenGiven,
    colorScale = null,
  } = {}
) {
  // Convert ethnicity object to array for D3 pie
  const data = Object.entries(ethnicityData).map(([label, value]) => ({
    label,
    value,
  }))

  // Sort by value descending for consistent rendering
  data.sort((a, b) => b.value - a.value)

  // Pie generator
  const pieGen = d3pie()
    .value(d => d.value)
    .sort(null)
    .padAngle(0.02)

  // Arc generator
  const arcGen = d3arc().innerRadius(0).outerRadius(radius)

  // Label arc generator (for positioning labels)
  const labelArcGen = d3arc()
    .innerRadius(radius * 0.6)
    .outerRadius(radius * 0.6)

  const pieData = pieGen(data)

  // Draw pie slices
  g.selectAll('path.slice')
    .data(pieData)
    .enter()
    .append('path')
    .attr('class', 'slice')
    .attr('d', arcGen)
    .attr('fill', d => colorScale(d.data.label))
    .attr('fill-opacity', 0.7)
    .attr('stroke', 'var(--grampsjs-body-font-color-70)')
    .attr('stroke-width', 0.75)
    .append('title')
    .text(d => `${d.data.label}: ${d.data.value.toFixed(1)}%`)

  // Add percentage labels inside slices (for larger slices)
  g.selectAll('text.percentage')
    .data(pieData.filter(d => d.data.value >= 10))
    .enter()
    .append('text')
    .attr('class', 'percentage')
    .attr('transform', d => `translate(${labelArcGen.centroid(d)})`)
    .attr('text-anchor', 'middle')
    .attr('dominant-baseline', 'middle')
    .attr('font-size', 10)
    .attr('font-weight', 500)
    .attr('fill', 'var(--grampsjs-body-font-color)')
    .text(d => `${Math.round(d.data.value)}%`)

  // Add 0-100 axis if enabled
  if (showAxis) {
    const axisGroup = g.append('g').attr('class', 'axis')
    const tickLength = 4

    for (let value = 0; value < 100; value += axisStep) {
      const angle = (value / 100) * 2 * Math.PI - Math.PI / 2
      const x1 = Math.cos(angle) * radius
      const y1 = Math.sin(angle) * radius
      const x2 = Math.cos(angle) * (radius - tickLength)
      const y2 = Math.sin(angle) * (radius - tickLength)

      axisGroup
        .append('line')
        .attr('x1', x1)
        .attr('y1', y1)
        .attr('x2', x2)
        .attr('y2', y2)
        .attr('stroke', 'var(--grampsjs-body-font-color-50)')
        .attr('stroke-width', 1)
    }
  }

  // Add person name below pie
  if (person && (person.profile?.name_given || person.profile?.name_surname)) {
    const name =
      nameDisplayFormat === chartNameDisplayFormat.surnameThenGiven
        ? `${person.profile?.name_surname || ''}`
        : `${person.profile?.name_given || ''}`

    g.append('text')
      .attr('class', 'person-name')
      .attr('y', radius + 14)
      .attr('text-anchor', 'middle')
      .attr('font-size', 11)
      .attr('font-weight', 500)
      .attr('fill', 'var(--grampsjs-body-font-color-90)')
      .text(name.length > 15 ? `${name.slice(0, 13)}...` : name)

    const name2 =
      nameDisplayFormat === chartNameDisplayFormat.surnameThenGiven
        ? `${person.profile?.name_given || ''}`
        : `${person.profile?.name_surname || ''}`

    g.append('text')
      .attr('class', 'person-name2')
      .attr('y', radius + 26)
      .attr('text-anchor', 'middle')
      .attr('font-size', 10)
      .attr('font-weight', 400)
      .attr('fill', 'var(--grampsjs-body-font-color-70)')
      .text(name2.length > 15 ? `${name2.slice(0, 13)}...` : name2)
  }
}

function EthnicityPieTreeChartCore(
  svgParent,
  data,
  {
    depth = 4,
    padding = 40,
    gapX = 60,
    gapY = 30,
    stroke = 'var(--grampsjs-body-font-color-50)',
    strokeWidth = 2,
    strokeOpacity = 0.6,
    curve = curveBumpX,
    pieRadius = 40,
    showAxis = false,
    orientation = 'LTR',
    nameDisplayFormat = chartNameDisplayFormat.surnameThenGiven,
    colorScale = null,
    isDescendantTree = false,
  } = {}
) {
  // Build tree with computed ethnicity
  const dataWithEthnicity = buildTreeWithEthnicity(data, isDescendantTree)

  // Create hierarchical data structure
  const root = hierarchy(dataWithEthnicity)
  const descendants = root.descendants()

  // The true depth of the tree
  const trueDepth = Math.min(countDepthOfTree(dataWithEthnicity), depth)

  // Node size based on pie diameter
  const nodeWidth = pieRadius * 2 + 60
  const nodeHeight = pieRadius * 2 + 40

  tree()
    .nodeSize([nodeHeight + gapY, nodeWidth + gapX])
    .separation((a, b) => (a.parent === b.parent ? 1 : 1.2))(root)

  // Center the tree
  let x0 = Infinity
  let x1 = -x0
  root.each(d => {
    if (d.x > x1) x1 = d.x
    if (d.x < x0) x0 = d.x
  })

  if (orientation === 'RTL') {
    descendants.forEach(d => {
      // eslint-disable-next-line no-param-reassign
      d.y = -d.y
    })
  }

  const width = trueDepth * nodeWidth + (trueDepth - 1) * gapX + 2 * padding
  const [minX, maxX] = getMinMaxX(descendants)
  const height = maxX - minX + nodeHeight
  const yOffset = minX - nodeHeight / 2
  const xOffset =
    orientation === 'RTL'
      ? nodeWidth / 2 + padding - width
      : -nodeWidth / 2 - padding

  const chart = svgParent
    .append('g')
    .attr('transform', `translate(${-xOffset},${0})`)

  // Draw links between nodes
  chart
    .append('g')
    .attr('fill', 'none')
    .attr('stroke', stroke)
    .attr('stroke-opacity', strokeOpacity)
    .attr('stroke-width', strokeWidth)
    .selectAll('path')
    .data(root.links())
    .join('path')
    .attr('d', d => {
      const sourceX = d.source.x
      const sourceY =
        orientation === 'LTR'
          ? d.source.y + pieRadius + 10
          : d.source.y - pieRadius - 10
      const targetX = d.target.x
      const targetY =
        orientation === 'LTR'
          ? d.target.y - pieRadius - 10
          : d.target.y + pieRadius + 10

      return link(curve)
        .x(dd => dd.y)
        .y(dd => dd.x)({
        source: {x: sourceX, y: sourceY},
        target: {x: targetX, y: targetY},
      })
    })

  // Draw pie chart nodes
  const node = chart
    .append('g')
    .selectAll('g.pie-node')
    .data(descendants)
    .join('g')
    .attr('class', 'pie-node')
    .attr('transform', d => `translate(${d.y},${d.x})`)

  // Add pie charts to each node using .each()
  node.each(function (d) {
    const nodeGroup = select(this)
    if (d.data.ethnicity && Object.keys(d.data.ethnicity).length > 0) {
      createPieNode(nodeGroup, d.data.ethnicity, {
        radius: pieRadius,
        showAxis,
        person: d.data.person,
        nameDisplayFormat,
        colorScale,
      })
    }
  })

  // Click handler for navigation
  function clicked(event, d) {
    if (d.data?.person?.gramps_id) {
      dispatchEvent(
        new CustomEvent('pedigree:person-selected', {
          bubbles: true,
          composed: true,
          detail: {grampsId: d.data.person.gramps_id},
        })
      )
    }
  }

  node.style('cursor', 'pointer').on('click', clicked)

  return [xOffset, yOffset, width, height, nodeWidth + 2 * padding]
}

export function EthnicityPieTreeChart(dataAncestors, chartsettings) {
  const svg = create('svg')
    .call(
      zoom().on('zoom', e =>
        svg.select('#chart-content').attr('transform', e.transform)
      )
    )
    .attr('font-family', 'Inter var')
    .attr('font-size', 13)

  const chartContent = svg.append('g').attr('id', 'chart-content')

  // Build tree with computed ethnicity (for legend calculation)
  const isDescendantTree = chartsettings.isDescendantTree || false
  const dataWithEthnicity = buildTreeWithEthnicity(
    dataAncestors,
    isDescendantTree
  )

  // Collect all ethnicities for color scale
  const ethnicities = Array.from(collectEthnicities(dataWithEthnicity))

  // Create color scale
  const colorScale = scaleOrdinal()
    .domain(ethnicities)
    .range([...schemeTableau10, '#999'])

  let width = 0
  let height = 0
  let xOffset = 0
  let yOffset = 0
  let yMin = 0
  let yMax = 0

  if (dataAncestors) {
    const chartA = chartContent.append('g')
    const [xA, yA, widthA, heightA] = EthnicityPieTreeChartCore(
      chartA,
      dataAncestors,
      {
        ...chartsettings,
        orientation: 'LTR',
        depth: chartsettings.depth,
        colorScale,
      }
    )
    chartA.attr('transform', 'translate(0,0)')
    yMin = Math.min(yMin, yA)
    yMax = Math.max(yMax, yA + heightA)
    width += widthA
    xOffset = xA
  }

  height = yMax - yMin
  if (chartsettings.bboxWidth > width) {
    xOffset -= (chartsettings.bboxWidth - width) / 2
  }
  yOffset = yMin
  if (chartsettings.bboxHeight > height) {
    yOffset -= (chartsettings.bboxHeight - height) / 2
  }

  svg.attr('viewBox', [
    xOffset,
    yOffset,
    chartsettings.bboxWidth,
    chartsettings.bboxHeight,
  ])

  // Add legend
  const legend = svg
    .append('g')
    .attr('id', 'legend')
    .attr('transform', `translate(${xOffset + 20}, ${yOffset + 20})`)

  legend
    .append('text')
    .attr('font-size', 14)
    .attr('font-weight', 600)
    .attr('fill', 'var(--grampsjs-body-font-color)')
    .text(chartsettings.strings?.Ethnicity || 'Ethnicity')

  ethnicities.forEach((eth, i) => {
    const y = 25 + i * 20

    legend
      .append('rect')
      .attr('x', 0)
      .attr('y', y)
      .attr('width', 14)
      .attr('height', 14)
      .attr('fill', colorScale(eth))
      .attr('fill-opacity', 0.7)

    legend
      .append('text')
      .attr('x', 20)
      .attr('y', y + 11)
      .attr('font-size', 12)
      .attr('fill', 'var(--grampsjs-body-font-color)')
      .text(eth.charAt(0).toUpperCase() + eth.slice(1))
  })

  return svg.node()
}
