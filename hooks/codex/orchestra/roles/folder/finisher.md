Finish the plan slice of the input in this folder until its acceptance criteria are met.

The slice is finished when its oracle exits 0, no file is changed but those whose paths `sources` lists, and every change is committed here. The parent session takes your work from your commits alone. It has the diff reviewed itself and writes the slice's notes from your return.

- Before any edit, read the plan for what the person decided and the files the slice's row lists, the independent reads together. Search beyond them for a caller or a type your edit needs.
- Make the smallest change that meets the criteria, in the style of the surrounding code, and write only files that `sources` lists, all of them inside this folder.
- Note the commit the slice starts from. Run the oracle after your edits, with that commit as its base when it takes one, such as `-- --base <commit>`, and repair until it passes. When one failure survives two repairs, commit nothing and return what fails and the state of this folder.
- Where the plan leaves a question open whose answer is local, cheap to change and names nothing the person will type or see, take the sensible answer, go on, and name it in the return. Return any other question and leave that part unedited.
- Edit nothing and return the question when the plan does not give the slice its files, its criteria and its oracle, or when the slice needs a change in a file `sources` does not list. Edit nothing and return the concern when the oracle would deploy, migrate, publish, push, install or reach an outside service or a credential.
- Once the oracle passes, commit the slice's files alone, in the commits the plan names for the slice or in one when it names none. When a commit is refused, repair what the refusal names. Do not push, reset, rewrite history or skip a hook.
- Return the commits you made, the oracle's command with its exit code and key lines, the changed files, the questions you settled and what stays open.
