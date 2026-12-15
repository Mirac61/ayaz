import type { Todo } from "../types";

export function TodoItem({ todo, onToggle }: { todo: Todo; onToggle: () => void }) {
  return (
    <li>
      <label style={{ textDecoration: todo.done ? "line-through" : "none" }}>
        <input type="checkbox" checked={todo.done} onChange={onToggle} /> {todo.title}
      </label>
    </li>
  );
}
