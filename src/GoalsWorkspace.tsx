import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { FolderOpen, Target } from "lucide-react";
import { ProjectsView } from "./ProjectsView";
import { CurrentGoals } from "./FlexibleGoals";
import { readDevicePreference, writeDevicePreference } from "./WorkspaceNavigation";

const tabs = [
  { id: "projects", title: "项目", Icon: FolderOpen },
  { id: "flexible", title: "灵活目标", Icon: Target },
] as const;
type GoalTab = typeof tabs[number]["id"];
export type GoalDestination = GoalTab | "new-project" | {kind:"project"|"goal";id:string};
export type ListState = "empty" | "past" | "populated" | "failed";

function destinationTab(destination: GoalDestination): GoalTab {
  return destination === "flexible" || (typeof destination === "object" && destination.kind === "goal")
    ? "flexible" : "projects";
}

function rememberedTab() {
  const saved = readDevicePreference("goals-tab");
  return tabs.find(tab => tab.id === saved)?.id;
}

type Props = Omit<ComponentProps<typeof ProjectsView>, "selected" | "onSelect" | "onListState" | "intro"> & {
  onArrive: () => void;
  refresh: number;
  onCreateGoal: () => void;
  onGoalsChanged: () => void;
};

export function GoalsWorkspace({ destination, onArrive, refresh, onCreateGoal, onGoalsChanged, ...projects }: Props) {
  const [choice, setChoice] = useState(rememberedTab);
  const [projectState, setProjectState] = useState<ListState>();
  const [goalState, setGoalState] = useState<ListState>();
  const [selected, setSelected] = useState<string | null>(null);
  const [focusGoal,setFocusGoal]=useState<string>();
  const controls = useRef<HTMLDivElement>(null);
  const { online, api, today, taxonomy, tagPending, onCreateTag } = projects;

  function choose(tab: GoalTab) {
    setChoice(tab);
    writeDevicePreference("goals-tab", tab);
  }

  // A shortcut or a newly saved item takes precedence over the last visited list.
  useEffect(() => {
    if (!destination || !online) return;
    choose(destinationTab(destination));
    setSelected(typeof destination==="object"&&destination.kind==="project"?destination.id:null);
    setFocusGoal(typeof destination==="object"&&destination.kind==="goal"?destination.id:undefined);
    window.scrollTo(0, 0);
    onArrive();
  }, [destination, online, onArrive]);

  // Resolve the initial list only once. Late reads must never override a manual choice.
  useEffect(() => {
    if (choice || destination || !projectState) return;
    const noCurrentProjects = projectState === "empty" || projectState === "past";
    if (noCurrentProjects && !goalState) return;
    const initial = noCurrentProjects && goalState === "populated" ? "flexible" : "projects";
    setChoice(initial);
    if (projectState !== "failed" && goalState !== "failed") writeDevicePreference("goals-tab", initial);
  }, [choice, destination, projectState, goalState]);

  const active = destination ? destinationTab(destination) : choice;
  const intro = projectState === "empty" && goalState === "empty" && <div className="goals-intro">
    <p><FolderOpen aria-hidden="true" size={19}/><span><strong>项目</strong>把装修新房拆成几个小任务。</span></p>
    <p><Target aria-hidden="true" size={19}/><span><strong>灵活目标</strong>按周期计次，例如每周运动 3 次。</span></p>
  </div>;

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
    else return;
    event.preventDefault();
    choose(tabs[next].id);
    controls.current?.querySelectorAll("button")[next].focus();
  }

  return <>
    {!selected && <>
      <div className="goals-tabs" ref={controls} role="tablist" aria-label="目标类型">
        {tabs.map(({ id, title, Icon }, index) => <button key={id} type="button" role="tab"
          id={"goals-tab-" + id} aria-controls={"goals-panel-" + id}
          aria-selected={active === id} tabIndex={(active ?? "projects") === id ? 0 : -1}
          className={active === id ? "primary-button" : "text-button"}
          onClick={() => choose(id)} onKeyDown={event => move(event, index)}>
          <Icon aria-hidden="true" size={18}/>{title}
        </button>)}
      </div>
      {!online ? <p role="status">任务列表尚未同步。</p> : !active && <p role="status">正在读取目标…</p>}
    </>}
    <div className="goals-panel" role={selected ? undefined : "tabpanel"} id="goals-panel-projects"
      aria-labelledby={selected ? undefined : "goals-tab-projects"} hidden={active !== "projects"}>
      <ProjectsView {...projects} selected={selected} onSelect={setSelected} onListState={setProjectState}
        destination={destination} intro={intro}/>
    </div>
    {!selected && <div className="goals-panel" role="tabpanel" id="goals-panel-flexible" aria-labelledby="goals-tab-flexible" hidden={active !== "flexible"}>
      {online && <CurrentGoals focusGoal={focusGoal} api={api} online={online} date={today} refresh={refresh}
        taxonomy={taxonomy} tagPending={tagPending} onCreateTag={onCreateTag}
        onCreate={onCreateGoal} onListState={setGoalState} onChanged={onGoalsChanged} intro={intro}/>}
    </div>}
  </>;
}
