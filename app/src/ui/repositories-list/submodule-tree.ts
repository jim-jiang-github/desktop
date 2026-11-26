import { SubmoduleEntry } from '../../models/submodule'

export interface ISubmoduleTreeNode {
  readonly entry: SubmoduleEntry
  readonly children: ReadonlyArray<ISubmoduleTreeNode>
}

export interface IVisibleSubmoduleTreeNode {
  readonly node: ISubmoduleTreeNode
  readonly depth: number
}

interface IMutableSubmoduleTreeNode {
  readonly entry: SubmoduleEntry
  readonly children: Array<IMutableSubmoduleTreeNode>
}

export function buildSubmoduleTree(
  entries: ReadonlyArray<SubmoduleEntry>
): ReadonlyArray<ISubmoduleTreeNode> {
  const nodes = new Map<string, IMutableSubmoduleTreeNode>()
  const roots = new Array<IMutableSubmoduleTreeNode>()

  for (const entry of entries) {
    nodes.set(entry.path, { entry, children: [] })
  }

  for (const entry of entries) {
    const node = nodes.get(entry.path)
    if (node === undefined) {
      continue
    }
    const segments = entry.path.split('/')
    let parent: IMutableSubmoduleTreeNode | undefined
    while (segments.length > 1 && parent === undefined) {
      segments.pop()
      parent = nodes.get(segments.join('/'))
    }

    if (parent === undefined) {
      roots.push(node)
    } else {
      parent.children.push(node)
    }
  }

  return roots
}

export function flattenSubmoduleTree(
  nodes: ReadonlyArray<ISubmoduleTreeNode>,
  expandedPaths: ReadonlySet<string>
): ReadonlyArray<IVisibleSubmoduleTreeNode> {
  const visible = new Array<IVisibleSubmoduleTreeNode>()
  const addVisible = (node: ISubmoduleTreeNode, depth: number) => {
    visible.push({ node, depth })
    if (expandedPaths.has(node.entry.path)) {
      for (const child of node.children) {
        addVisible(child, depth + 1)
      }
    }
  }

  for (const node of nodes) {
    addVisible(node, 0)
  }

  return visible
}
