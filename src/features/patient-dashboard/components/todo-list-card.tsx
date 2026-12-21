import { PanelCard } from "@/components/shared/panel-card";
import type { Person } from "@/features/family/lib/people";
import { TodoItem } from "@/features/patient-dashboard/components/todo-item";
import type { PatientTodo } from "@/features/patient-dashboard/lib/todos";

type TodoListCardProps = {
  todos: PatientTodo[];
  people: Person[];
  today: string;
};

// What the patient should do next (DASH-01): tests to book, follow-ups,
// new reports, payments and their profile. Renders nothing when it's empty.
export function TodoListCard({ todos, people, today }: TodoListCardProps) {
  if (todos.length === 0) return null;
  const familyMember = (id: string) =>
    people.find((person) => person.id === id && person.relation !== "self") ??
    null;

  return (
    <PanelCard
      title="To do"
      description={
        todos.length === 1
          ? "1 thing needs you"
          : `${todos.length} things need you`
      }
    >
      <ul className="divide-y">
        {todos.map((todo) => (
          <TodoItem
            key={todo.key}
            todo={todo}
            person={familyMember(todo.careRecipientId)}
            today={today}
          />
        ))}
      </ul>
    </PanelCard>
  );
}
