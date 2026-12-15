import { TodoItem } from "./components/TodoItem";
import { useTodos } from "./hooks/useTodos";
import { remaining } from "./types";

export function App() {
  const { todos, toggle, add } = useTodos([
    { id: 1, title: "Open this file", done: true },
    { id: 2, title: "Change something", done: false },
  ]);
  return (
    <main>
      <h1>try-ws</h1>
      <ul>
        {todos.map((t) => (
          <TodoItem key={t.id} todo={t} onToggle={() => toggle(t.id)} />
        ))}
      </ul>
      <p>{remaining(todos)} left</p>
      <button onClick={() => add(`Todo ${todos.length + 1}`)}>Add</button>
    </main>
  );
}
