import cytoscape from 'cytoscape';
import { useEffect, useRef } from 'react';
import { formatPredicate, plural } from '../format';
import type { GraphView } from '../graph';

const COLORS: Record<string, string> = {
  person: '#5aa2ee',
  place: '#3fbf7f',
  thing: '#f0954a',
  concept: '#b98ae0',
};

const STYLE: cytoscape.StylesheetStyle[] = [
  {
    selector: 'node',
    style: {
      label: 'data(label)',
      color: '#e6eaf2',
      'font-size': '12px',
      'text-valign': 'bottom',
      'text-margin-y': 6,
      'text-wrap': 'ellipsis',
      'text-max-width': '120px',
      'text-outline-color': '#0f1218',
      'text-outline-width': 2,
      width: 'data(size)',
      height: 'data(size)',
    },
  },
  ...Object.entries(COLORS).map(([type, color]) => ({
    selector: `node[type = "${type}"]`,
    style: { 'background-color': color },
  })),
  { selector: 'node:selected', style: { 'border-width': 4, 'border-color': '#ffffff' } },
  {
    selector: 'edge',
    style: {
      width: 1.5,
      'line-color': '#4a5266',
      'target-arrow-color': '#4a5266',
      'target-arrow-shape': 'triangle',
      'curve-style': 'bezier',
      label: 'data(label)',
      'font-size': '10px',
      'min-zoomed-font-size': 8,
      color: '#a4aec2',
      'text-rotation': 'autorotate',
      'text-background-color': '#0f1218',
      'text-background-opacity': 0.85,
      'text-background-padding': '2px',
    },
  },
  { selector: 'edge[?outdated]', style: { 'line-style': 'dashed', opacity: 0.6 } },
  { selector: '.faded', style: { opacity: 0.2 } },
];

const MAX_START_ZOOM = 1.3;
const MAX_FORCE_NODES = 600;

/** The force layout looks good, but with thousands of nodes the page freezes for ten seconds. */
function layoutFor(nodes: number): cytoscape.LayoutOptions {
  if (nodes > MAX_FORCE_NODES) {
    return {
      name: 'concentric',
      concentric: (node) => node.degree(false),
      levelWidth: () => 1,
      minNodeSpacing: 12,
      animate: false,
    };
  }
  const small = nodes <= 150;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  return {
    name: 'cose',
    animate: small && !calm ? 'end' : false,
    animationDuration: 400,
    nodeDimensionsIncludeLabels: true,
    nodeRepulsion: () => 60000,
    idealEdgeLength: () => 120,
    edgeElasticity: () => 100,
    gravity: 0.3,
    numIter: small ? 1000 : 300,
    randomize: true,
  } as cytoscape.LayoutOptions;
}

interface Props {
  view: GraphView;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
}

function toElements({ entities, edges }: GraphView): cytoscape.ElementDefinition[] {
  const degree = new Map<number, number>();
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  return [
    ...entities.map((e) => ({
      data: {
        id: String(e.id),
        label: e.name,
        type: e.type,
        size: Math.min(26 + 4 * (degree.get(e.id) ?? 0), 64),
      },
    })),
    ...edges.map((e) => ({
      data: {
        id: e.id,
        source: String(e.source),
        target: String(e.target),
        label: formatPredicate(e.predicate),
        outdated: e.outdated,
      },
    })),
  ];
}

export function KnowledgeGraph({ view, selectedId, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const graph = useRef<cytoscape.Core | null>(null);

  useEffect(() => {
    if (!container.current) return;
    const cy = cytoscape({
      container: container.current,
      elements: toElements(view),
      style: STYLE,
      minZoom: 0.1,
      maxZoom: 3,
      layout: layoutFor(view.entities.length),
    });

    cy.on('tap', 'node', (event) => onSelect(Number(event.target.id())));
    cy.on('tap', (event) => {
      if (event.target === cy) onSelect(null);
    });
    // A graph of three nodes should not be stretched over the whole screen.
    cy.one('layoutstop', () => {
      if (cy.zoom() > MAX_START_ZOOM) cy.zoom(MAX_START_ZOOM).center();
    });
    // The side panel changes the canvas size and may cover the selected node.
    const observer = new ResizeObserver(() => {
      cy.resize();
      const selected = cy.nodes(':selected');
      if (selected.nonempty()) cy.center(selected);
    });
    observer.observe(container.current);

    graph.current = cy;
    return () => {
      observer.disconnect();
      cy.destroy();
      graph.current = null;
    };
  }, [view, onSelect]);

  useEffect(() => {
    const cy = graph.current;
    if (!cy) return;
    cy.elements().unselect().removeClass('faded');
    if (selectedId === null) return;
    const node = cy.getElementById(String(selectedId));
    if (node.empty()) return;
    node.select();
    cy.elements().not(node.closedNeighborhood()).addClass('faded');
    cy.center(node);
  }, [selectedId, view]);

  return (
    <div
      ref={container}
      className="graph"
      role="img"
      aria-label={`Graph: ${plural(view.entities.length, 'entity', 'entities')}, ${plural(view.edges.length, 'link', 'links')}. The list next to it shows the same`}
    />
  );
}
