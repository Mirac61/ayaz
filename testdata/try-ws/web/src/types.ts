export interface Todo {
  id: number;
  title: string;
  done: boolean;
}

/** Returns a new list with the todo of the given id flipped. */
export function toggle(todos: Todo[], id: number): Todo[] {
  return todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
}

export function remaining(todos: Todo[]): number {
  return todos.filter((t) => !t.done).length;
}
