import type { ReactNode } from 'react'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import type { Edge, Node } from '@xyflow/react'
import { run } from '../../interpreter/evaluator'

let capturedNodes: Node[] = []
let capturedEdges: Edge[] = []

vi.mock('@xyflow/react', async () => {
  const React = await import('react')
  return {
    ReactFlow: ({
      nodes,
      edges,
      nodeTypes,
      children,
    }: {
      nodes: Node[]
      edges: Edge[]
      nodeTypes: Record<string, (props: { data: unknown }) => ReactNode>
      children?: ReactNode
    }) => {
      capturedNodes = nodes
      capturedEdges = edges
      return (
        <div data-testid="mock-reactflow">
          {nodes.map((n) => {
            const Comp = nodeTypes[n.type ?? '']
            return Comp ? <div key={n.id}><Comp data={n.data} /></div> : null
          })}
          {children}
        </div>
      )
    },
    Background: () => null,
    BackgroundVariant: { Dots: 'dots' },
    Controls: () => null,
    Handle: ({ id, type }: { id?: string; type: string }) => (
      <span data-testid={`handle-${type}-${id ?? ''}`} />
    ),
    Panel: ({ children, className }: { children?: ReactNode; className?: string }) => (
      <div className={className}>{children}</div>
    ),
    Position: { Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' },
    useNodesState: <T extends Node>(initial: T[]) => {
      const [val, setVal] = React.useState<T[]>(initial)
      return [val, setVal, () => {}] as const
    },
    useEdgesState: <T extends Edge>(initial: T[]) => {
      const [val, setVal] = React.useState<T[]>(initial)
      return [val, setVal, () => {}] as const
    },
  }
})

import { CanvasView } from '../CanvasView'

describe('CanvasView — dict edge labels, collapsed handles, and output panel', () => {
  afterEach(() => {
    capturedNodes = []
    capturedEdges = []
    cleanup()
  })

  it('formats dict edge labels without raw internal tag prefix and reroutes edges when collapsed', () => {
    const src = `xs: list[int] = [1, 2]
d: dict[str, list[int]] = {"nums": xs}
print(len(d))
`
    const last = run(src).at(-1)!
    render(<CanvasView snapshot={last} />)

    // Dict -> list edge should display `'nums'`, NOT raw `'S:nums'`
    const dictEdge = capturedEdges.find((e) => e.source.startsWith('heap-'))
    expect(dictEdge).toBeDefined()
    expect(dictEdge!.label).toBe("'nums'")
    expect(dictEdge!.sourceHandle).toBe('e-0')

    // Output panel renders printed line
    expect(screen.getByText('Output')).toBeDefined()
    const outputPanel = screen.getByText('Output').closest('.cv-output-panel')
    expect(outputPanel?.textContent).toContain('1')

    // Collapse Globals frame by clicking its header — outgoing edges reroute to collapsed-out
    expect(capturedNodes.some((n) => n.id === 'frame-0')).toBe(true)
    fireEvent.click(screen.getByText('Globals'))
    const globalsEdges = capturedEdges.filter((e) => e.source === 'frame-0')
    expect(globalsEdges.length).toBeGreaterThan(0)
    expect(globalsEdges.every((e) => e.sourceHandle === 'collapsed-out')).toBe(true)
    expect(screen.getByTestId('handle-source-collapsed-out')).toBeDefined()
  })
})
