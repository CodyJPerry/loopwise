import { startTransition, type FormEvent } from "react";

/**
 * A form's onSubmit that dispatches a useActionState action without React's automatic form reset.
 * With `<form action={...}>` React 19 clears uncontrolled fields after every submit, so a server
 * error ("Add at least one subject.") would also wipe the URL and title the learner typed. Browser
 * validation (required, type=url) still runs first, because the submit event only fires once the
 * form is valid. Reset on success yourself where that is wanted.
 */
export function submitKeepingValues(dispatch: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  };
}
