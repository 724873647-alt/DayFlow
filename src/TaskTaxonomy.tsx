import { workspaceFetch as fetch } from "./workspace-fetch";
import { useState } from "react";

export type Tag = { id: string; name: string; archivedAt: string | null; recommended: boolean };
type Category = Omit<Tag, "recommended"> & { parentId: string | null; isInbox: boolean };
export type Taxonomy = { categories: Category[]; tags: Tag[] };
export type TaskClassification = { categoryId?: string; tagIds?: string[] };
export const emptyTaxonomy: Taxonomy = { categories: [], tags: [] };

export function CategoryOptions({ categories, forFilter = false, selected }: {
  categories: Category[]; forFilter?: boolean; selected?: string;
}) {
  return categories.filter(category => !category.parentId && (!forFilter || !category.isInbox))
    .filter(category => !category.archivedAt || category.id === selected)
    .map(category => <option key={category.id} value={category.id} disabled={Boolean(category.archivedAt)}>
      {category.isInbox ? "不分类" : category.name || "（旧分类）"}{category.archivedAt ? "（已停用）" : ""}
    </option>);
}

export async function createTag(api: string, name: string): Promise<Tag> {
  const response = await fetch(api + "/tags", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "创建标签失败");
  return data.tag;
}

export function ClassificationFields({ taxonomy, value, onChange, onCreateTag }: {
  taxonomy: Taxonomy; value: TaskClassification; onChange: (value: TaskClassification) => void;
  onCreateTag: (name: string) => Promise<Tag>;
}) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inbox = taxonomy.categories.find(category => category.isInbox);
  const tagIds = value.tagIds ?? [];
  const search = query.trim().toLowerCase();
  const choices = taxonomy.tags.filter(tag => tagIds.includes(tag.id) ||
    (!tag.archivedAt && (search ? tag.name.toLowerCase().includes(search) : tag.recommended)));
  const canCreate = Boolean(search) && !taxonomy.tags.some(tag => tag.name.toLowerCase() === search);

  async function addTag() {
    setBusy(true);
    setError("");
    try {
      const tag = await onCreateTag(query.trim());
      onChange({ ...value, tagIds: [...tagIds, tag.id] });
      setQuery("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建标签失败");
    } finally {
      setBusy(false);
    }
  }
  if (!inbox) return null;
  return <>
    <label>分类
      <select aria-label="分类" disabled={busy} value={value.categoryId ?? inbox.id}
        onChange={event => onChange({ ...value, categoryId: event.target.value })}>
        <CategoryOptions categories={taxonomy.categories} selected={value.categoryId}/>
      </select>
    </label>
    <details className="task-tags">
      <summary>标签（已选 {tagIds.length}）</summary>
      <input aria-label="搜索标签" placeholder="搜索或输入新标签" value={query} maxLength={80} disabled={busy}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter") event.preventDefault();
        }}/>
      {canCreate && <button type="button" className="text-button" disabled={busy} onClick={() => void addTag()}>新建标签「{query.trim()}」</button>}
      {error && <p role="alert">{error}</p>}
      <div className="tax-tag-options">
        {choices.map(tag =>
          <label key={tag.id}>
            <input type="checkbox" disabled={busy} checked={tagIds.includes(tag.id)}
              onChange={event => onChange({ ...value, tagIds: event.target.checked ? [...tagIds, tag.id] : tagIds.filter(id => id !== tag.id) })}/>
            {tag.name}{tag.archivedAt ? "（已归档）" : ""}
          </label>,
        )}
      </div>
    </details>
  </>;
}

export function TaxonomyManager({ api, taxonomy, onChange, onRelated }: {
  api: string; taxonomy: Taxonomy; onChange: (value: Taxonomy) => void;
  onRelated: (kind: "categories" | "tags", id: string) => void;
}) {
  const [categoryName, setCategoryName] = useState("");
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
      const items = <T extends { id: string; name: string },>(items: T[], item: T) =>
        (itemId ? items.map(old => old.id === itemId ? item : old) : [...items, item])
          .sort((a, b) => a.name.localeCompare(b.name, "zh"));
      if (kind === "categories") {
        onChange({ ...taxonomy, categories: items(taxonomy.categories, data.category) });
        if (!itemId) setCategoryName("");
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

  function renderItem(kind: "categories" | "tags", item: Category | Tag) {
    return <div key={item.id} className="taxonomy-item">
      {editing === item.id ? <form onSubmit={event => { event.preventDefault(); void save(kind, { name: rename }, item.id); }}>
        <input aria-label="新名称" value={rename} maxLength={80} required onChange={event => setRename(event.target.value)}/>
        <button className="text-button" disabled={busy || !rename.trim()}>保存名称</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(null)}>取消</button>
      </form> : <>
        <span>{item.name || "（空白旧分类）"}{item.archivedAt ? "（已归档）" : ""}</span>
          <button className="text-button" disabled={busy} onClick={() => { setEditing(item.id); setRename(item.name); }}>重命名</button>
          <button className="text-button" disabled={busy} onClick={() => void save(kind, { archived: !item.archivedAt }, item.id)}>
            {item.archivedAt ? "恢复" : "归档"}
          </button>
          <button className="text-button" onClick={() => onRelated(kind, item.id)}>相关任务</button>
      </>}
    </div>;
  }

  const categories = taxonomy.categories.filter(category => !category.isInbox);
  const archivedCategories = categories.filter(category => category.archivedAt);
  const archivedTags = taxonomy.tags.filter(tag => tag.archivedAt);
  return <section className="taxonomy-manager">
    {error && <p role="alert">{error}</p>}
    <h3>分类</h3>
    <form onSubmit={event => { event.preventDefault(); void save("categories", { name: categoryName }); }}>
      <input aria-label="新分类名称" value={categoryName} maxLength={80} required onChange={event => setCategoryName(event.target.value)}/>
      <button className="primary-button" disabled={busy || !categoryName.trim()}>新建分类</button>
    </form>
    {categories.filter(category => !category.archivedAt).map(category => renderItem("categories", category))}
    <h3>标签</h3>
    <form onSubmit={event => { event.preventDefault(); void save("tags", { name: tagName }); }}>
      <input aria-label="新标签名称" value={tagName} maxLength={80} required onChange={event => setTagName(event.target.value)}/>
      <button className="primary-button" disabled={busy || !tagName.trim()}>新建标签</button>
    </form>
    {taxonomy.tags.filter(tag => !tag.archivedAt).map(tag => renderItem("tags", tag))}
    {(archivedCategories.length > 0 || archivedTags.length > 0) && <details>
      <summary>已归档的分类与标签</summary>
      <p className="muted">历史任务、目标和项目保留原有归属。</p>
      {archivedCategories.map(category => renderItem("categories", category))}
      {archivedTags.map(tag => renderItem("tags", tag))}
    </details>}
  </section>;
}
