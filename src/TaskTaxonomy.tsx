import { useState } from "react";

type Tag = { id: string; name: string; archivedAt: string | null };
type Category = Tag & { parentId: string | null; isInbox: boolean };
export type Taxonomy = { categories: Category[]; tags: Tag[] };
export type TaskClassification = { categoryId?: string; tagIds?: string[] };
export const emptyTaxonomy: Taxonomy = { categories: [], tags: [] };

export function CategoryOptions({ categories, includeArchived = false, selected }: {
  categories: Category[]; includeArchived?: boolean; selected?: string;
}) {
  return categories.filter(category => !category.parentId).flatMap(root =>
    [root, ...categories.filter(category => category.parentId === root.id)]
      .filter(category => includeArchived || !category.archivedAt || category.id === selected)
      .map(category => <option key={category.id} value={category.id} disabled={!includeArchived && Boolean(category.archivedAt)}>
        {category.parentId ? root.name + " / " : ""}{category.name || "（空白旧分类）"}{category.archivedAt ? "（已归档）" : ""}
      </option>),
  );
}

export function ClassificationFields({ taxonomy, value, onChange }: {
  taxonomy: Taxonomy; value: TaskClassification; onChange: (value: TaskClassification) => void;
}) {
  const inbox = taxonomy.categories.find(category => category.isInbox);
  const tagIds = value.tagIds ?? [];
  if (!inbox) return null;
  return <>
    <label>分类
      <select aria-label="分类" value={value.categoryId ?? inbox.id}
        onChange={event => onChange({ ...value, categoryId: event.target.value })}>
        <CategoryOptions categories={taxonomy.categories} selected={value.categoryId}/>
      </select>
    </label>
    <details className="task-tags">
      <summary>标签（已选 {tagIds.length}）</summary>
      <div className="tax-tag-options">
        {taxonomy.tags.filter(tag => !tag.archivedAt || tagIds.includes(tag.id)).map(tag =>
          <label key={tag.id}>
            <input type="checkbox" checked={tagIds.includes(tag.id)}
              onChange={event => onChange({ ...value, tagIds: event.target.checked ? [...tagIds, tag.id] : tagIds.filter(id => id !== tag.id) })}/>
            {tag.name}{tag.archivedAt ? "（已归档）" : ""}
          </label>,
        )}
      </div>
    </details>
  </>;
}

export function TaxonomyManager({ api, taxonomy, onChange }: {
  api: string; taxonomy: Taxonomy; onChange: (value: Taxonomy) => void;
}) {
  const [categoryName, setCategoryName] = useState("");
  const [parentId, setParentId] = useState("");
  const [tagName, setTagName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(kind: "categories" | "tags", body: object, itemId?: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(api + "/" + kind + (itemId ? "/" + itemId : ""), {
        method: itemId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "保存失败");
      const items = (items: Tag[], item: Tag) =>
        (itemId ? items.map(old => old.id === itemId ? item : old) : [...items, item])
          .sort((a, b) => a.name.localeCompare(b.name, "zh"));
      if (kind === "categories") {
        onChange({ ...taxonomy, categories: items(taxonomy.categories, data.category) as Category[] });
        if (!itemId) setCategoryName("");
        if (parentId === itemId && data.category.archivedAt) setParentId("");
      } else {
        onChange({ ...taxonomy, tags: items(taxonomy.tags, data.tag) });
        if (!itemId) setTagName("");
      }
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  function renderItem(kind: "categories" | "tags", item: Tag, fixed = false) {
    return <div key={item.id} className="taxonomy-item">
      {editing === item.id ? <form onSubmit={event => { event.preventDefault(); void save(kind, { name: rename }, item.id); }}>
        <input aria-label="新名称" value={rename} maxLength={80} required onChange={event => setRename(event.target.value)}/>
        <button className="text-button" disabled={busy || !rename.trim()}>保存名称</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(null)}>取消</button>
      </form> : <>
        <span>{item.name || "（空白旧分类）"}{item.archivedAt ? "（已归档）" : ""}</span>
        {!fixed && <>
          <button className="text-button" disabled={busy} onClick={() => { setEditing(item.id); setRename(item.name); }}>重命名</button>
          <button className="text-button" disabled={busy}
            onClick={() => void save(kind, { archived: !item.archivedAt }, item.id)}>{item.archivedAt ? "恢复" : "归档"}</button>
        </>}
      </>}
    </div>;
  }

  const roots = taxonomy.categories.filter(category => !category.parentId);
  return <section className="taxonomy-manager">
    <h2>分类与标签管理</h2>
    {error && <p role="alert">{error}</p>}
    <h3>分类</h3>
    <form onSubmit={event => { event.preventDefault(); void save("categories", { name: categoryName, parentId: parentId || null }); }}>
      <input aria-label="新分类名称" value={categoryName} maxLength={80} required onChange={event => setCategoryName(event.target.value)}/>
      <select aria-label="上级分类" value={parentId} onChange={event => setParentId(event.target.value)}>
        <option value="">顶级分类</option>
        {roots.filter(root => !root.isInbox && !root.archivedAt).map(root => <option key={root.id} value={root.id}>{root.name}</option>)}
      </select>
      <button className="primary-button" disabled={busy || !categoryName.trim()}>新建分类</button>
    </form>
    {roots.map(root => <div key={root.id}>
      {renderItem("categories", root, root.isInbox)}
      <div className="taxonomy-children">
        {taxonomy.categories.filter(category => category.parentId === root.id).map(category => renderItem("categories", category))}
      </div>
    </div>)}
    <h3>标签</h3>
    <form onSubmit={event => { event.preventDefault(); void save("tags", { name: tagName }); }}>
      <input aria-label="新标签名称" value={tagName} maxLength={80} required onChange={event => setTagName(event.target.value)}/>
      <button className="primary-button" disabled={busy || !tagName.trim()}>新建标签</button>
    </form>
    {taxonomy.tags.map(tag => renderItem("tags", tag))}
  </section>;
}
