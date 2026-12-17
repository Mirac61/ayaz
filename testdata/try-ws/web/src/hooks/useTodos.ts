import { useState } from "react";
import { toggle, type Todo } from "../types";

export function useTodos(initial: Todo[]) {
  const [todos, setTodos] = useState(initial);
  return {
    todos,
    toggle: (id: number) => setTodos((cur) => toggle(cur, id)),
    add: (title: string) => setTodos((cur) => [...cur, { id: cur.length + 1, title, done: false }]),
  };
}
