import { useEffect,useState } from "react";
import bfs from "../algorithms/bfs.js";
import dfs from "../algorithms/dfs.js";
import dijkstra from "../algorithms/dijkstra.js";
import Kruskal from "../algorithms/kruskal.js";
import tarjan from "../algorithms/tarjan.js";

const initialNodeAId = "10000000-0000-4000-8000-000000000001";
const initialNodeBId = "10000000-0000-4000-8000-000000000002";

export default function useGraph() {
  const [nodes, setNodes] = useState([
    { id: initialNodeAId, label: "A" },
    { id: initialNodeBId, label: "B" },
  ]);

  const [edges, setEdges] = useState([
    {
      id: "10000000-0000-4000-8000-000000000003",
      source: initialNodeAId,
      target: initialNodeBId,
      weight: 5,
    },
  ]);

  const [vertex, setVertex] = useState("");

  const [weight, setWeight] = useState("");

  const [source, setSource] = useState("");

  const [target, setTarget] = useState("");

  const [deleteNode, setDeleteNode] = useState("");

  const [deleteSource, setDeleteSource] = useState("");

  const [deleteTarget, setDeleteTarget] = useState("");

  const [deleteWeight, setDeleteWeight] = useState("");

  const [directed, setDirected] = useState(true);

  const [startBFS, setStartBFS] = useState("");
  const [startDFS, setStartDFS] = useState("");

  const [bfsStep,setBfsStep] = useState(-1);
  const [isBfsPlaying,setIsBfsPlaying]=useState(false);

  const [dfsStep, setDfsStep] = useState(-1);
  const [isDfsPlaying, setIsDfsPlaying] = useState(false);

  const [BfsResult, setBfsResult] = useState(null);
  const [DfsResult, setDfsResult] = useState(null);

  const [startDijkstra, setStartDijkstra] = useState("");
  const [DijkstraResult, setDijkstraResult] = useState("");

  
  const [dijkstraStep,setDijkstraStep]=useState(-1);
  const [isDijkstraPlaying, setIsDijkstraPlaying]=useState(false);


  const [MSTResult, setMSTResult]=useState(null);

  const [tarjanResult, setTarjanResult]=useState(null);

  function resetAlgorithmState(){
    setBfsResult(null);
    setDfsResult(null);
    setDijkstraResult(null);
    setMSTResult(null);
    setTarjanResult(null);

    setBfsStep(-1);
    setDfsStep(-1);
    setDijkstraStep(-1);

    setIsBfsPlaying(false);
    setIsDfsPlaying(false);
    setIsDijkstraPlaying(false);
  }

  function changeDirectedMode(value){
    if (value===directed){
      return;
    }
    resetAlgorithmState();
    setDirected(value);
  }

  function ensureGraphHasNodes(algo){
    if (nodes.length===0){
      alert(`Add nodes before running ${algo}`);
      return false;
    }
    return true;
  }

  function findNodeByLabel(value) {
    const label = value.trim();
    return nodes.find((node) => node.label === label);
  }

  function addNode() {
    const label = vertex.trim();

    if (!label){
      alert("Enter a vertex name");
      return;
    }

    const newNode = {
      id: crypto.randomUUID(),
      label,
    };

    if (nodes.some((node) => node.label === label)) {
      alert("Node already exists");
      return;
    }

    setNodes((prevNodes) => [...prevNodes, newNode]);
    resetAlgorithmState();
    setVertex("");
  }

  function replaceGraph(graphData){
    setNodes(graphData.nodes);
    setEdges(graphData.edges);
    setDirected(graphData.directed);
    resetAlgorithmState();
  }

  function addEdge() {
    if (weight.trim() === "") {
      alert("Enter a valid weight");
      return;
    }

    const parsedWeight = Number(weight);
    if (!Number.isFinite(parsedWeight)) {
      alert("Enter a valid weight");
      return;
    }

    const sourceNode = findNodeByLabel(source);
    if (!sourceNode) {
      alert("Source node does not exist");
      setSource("");
      return;
    }

    const targetNode = findNodeByLabel(target);
    if (!targetNode) {
      alert("Target node does not exist");
      setTarget("");
      return;
    }

    const newEdge = {
      id: crypto.randomUUID(),
      source: sourceNode.id,
      target: targetNode.id,
      weight: parsedWeight,
    };

    setEdges((prevEdges) => [...prevEdges, newEdge]);
    resetAlgorithmState();
    setSource("");
    setTarget("");
    setWeight("");
  }

  function removeNode() {
    const node = findNodeByLabel(deleteNode);
    if (!node) {
      alert("Vertex does not exist");
      setDeleteNode("");
      return;
    }

    setNodes((prevNodes) => prevNodes.filter((item) => item.id !== node.id));
    setEdges((prevEdges) =>
      prevEdges.filter(
        (edge) => edge.source !== node.id && edge.target !== node.id,
      ),
    );

    resetAlgorithmState();

    setDeleteNode("");
  }

  function removeEdge() {
    const parsedDeleteWeight = Number(deleteWeight);

    if (deleteWeight.trim() === "" || !Number.isFinite(parsedDeleteWeight)) {
      alert("Enter a valid weight to remove");
      return;
    }

    const sourceNode = findNodeByLabel(deleteSource);
    if (!sourceNode) {
      alert("Source node does not exist");
      setDeleteSource("");
      return;
    }

    const targetNode = findNodeByLabel(deleteTarget);
    if (!targetNode) {
      alert("Target node does not exist");
      setDeleteTarget("");
      return;
    }

    setEdges((prevEdges) =>
      prevEdges.filter((edge) => {
        if (directed) {
          return !(
            edge.source === sourceNode.id &&
            edge.target === targetNode.id &&
            edge.weight === parsedDeleteWeight
          );
        }

        return !(
          (edge.source === sourceNode.id &&
            edge.target === targetNode.id &&
            edge.weight === parsedDeleteWeight) ||
          (edge.source === targetNode.id &&
            edge.target === sourceNode.id &&
            edge.weight === parsedDeleteWeight)
        );
      }),
    );

    resetAlgorithmState();

    setDeleteSource("");
    setDeleteTarget("");
    setDeleteWeight("");
  }

  function clearGraph() {

    if (!window.confirm("Clear the entire graph")) return;
    setNodes([]);
    setEdges([]);
    resetAlgorithmState();
  }

  function clearTraversal(){
    resetAlgorithmState();
  }




  //bfs

  function runBFS() {
    if (!ensureGraphHasNodes("BFS")) return;

    if (!startBFS.trim()) {
      alert("Please enter a start node for BFS");
      return;
    }

    const startNode = findNodeByLabel(startBFS);
    if (!startNode) {
      alert(`Start node '${startBFS}' not found`);
      return;
    }

    const result = bfs(nodes, edges, startNode.id, directed);
    console.log("BFS result (computed):", result);

    if (result.error){
      alert(result.error);
      return;
    }

    setBfsResult(result);
    setBfsStep(-1);
    setIsBfsPlaying(false);
    setStartBFS("");
  }

  function nextBfsStep(){
    if (!BfsResult || bfsStep >= BfsResult.order.length-1){
      setIsBfsPlaying(false);
      return;
    }
    setBfsStep((step)=>step+1);

  }

  function playBfs(){
    if (!BfsResult){
      alert("Run BFS first");
      return;
    }

    if (isDfsPlaying){
      const shouldSwitch=window.confirm("DFS is currently playing. Stop DFS and start BFS?",);
      if (!shouldSwitch){
        return;
      }
      setIsDfsPlaying(false);
    }

    if (bfsStep>=BfsResult.order.length-1){
        setBfsStep(-1);
    }

    setIsBfsPlaying(true);
  }

  function pauseBfs(){
    setIsBfsPlaying(false);
  }

  function resetBfs(){
    setIsBfsPlaying(false);
    setBfsStep(-1);
  }


  //dfs 

  function runDFS() {
    if (!ensureGraphHasNodes("DFS")) return;

    if (!startDFS.trim()) {
      alert("Please enter a start node for DFS");
      return;
    }

    const startNode = findNodeByLabel(startDFS);
    if (!startNode) {
      alert(`Start node '${startDFS}' not found`);
      return;
    }

    const result = dfs(edges, nodes, startNode.id, directed);
    console.log("DFS result (computed):", result);

    if (result.error) {
      alert(result.error);
      return;
    }

    setDfsResult(result);
    setDfsStep(-1);
    setIsDfsPlaying(false);

    setStartDFS("");
  }

  function nextDfsStep() {
    if (!DfsResult || dfsStep >= DfsResult.order.length - 1) {
      setIsDfsPlaying(false);
      return;
    }

    setDfsStep((step) => step + 1);
  }

  function playDfs() {
    if (!DfsResult) {
      alert("Run DFS first");
      return;
    }

    if (isBfsPlaying){
      const shouldSwitch=window.confirm("BFS is currently. Stop BFS and starts DFS?",);

      if (!shouldSwitch){
        return;
      }

      setIsBfsPlaying(false);
    }

    if (dfsStep >= DfsResult.order.length - 1) {
      setDfsStep(-1);
    }

    setIsDfsPlaying(true);
  }

  function pauseDfs() {
    setIsDfsPlaying(false);
  }

  function resetDfs() {
    setIsDfsPlaying(false);
    setDfsStep(-1);
  }



  //dijkstra  

  function runDijkstra() {

    if (!ensureGraphHasNodes("Dijkstra")) return;

    if (!startDijkstra.trim()) {
      alert("Please enter a start node for Dijkstra");
      return;
    }

    const startNode = findNodeByLabel(startDijkstra);
    if (!startNode) {
      alert(`Start node '${startDijkstra}' not found`);
      return;
    }

    const negativeEdges=edges.some((edge)=>{return edge.weight<0});
    if (negativeEdges){
          alert("Dijkstra cannot run with negative edge weights");
          return;
    }

    const result=dijkstra(nodes,edges,startNode.id,directed);
    console.log('Dijkstra Result: ', result);

    if (result.error){
      alert(result.error);
      return;
    }

    setDijkstraResult(result);
    setDijkstraStep(-1);
    setIsDijkstraPlaying(false);

    setStartDijkstra("");

    // Store the new complete Dijkstra result, reset the animation position, and make sure playback starts fresh.

    // Without resetting the step, running Dijkstra again could begin halfway through the previous animation or immediately appear finished.
  }

  function nextDijkstraStep(){
    if (!DijkstraResult || dijkstraStep>= DijkstraResult.order.length-1){
      setIsDijkstraPlaying(false);
      return;
    }
    setDijkstraStep((step)=>step+1);
  }

  function playDijkstra(){
    if (!DijkstraResult){
      alert("Run dijkstra first");
      return;
    }
    if (dijkstraStep>=DijkstraResult.order.length-1){
      setDijkstraStep(-1);
    }

    setIsDijkstraPlaying(true);
  }

  function pauseDijkstra(){
    setIsDijkstraPlaying(false);
  }

  function resetDijkstra(){
    setIsDijkstraPlaying(false);
    setDijkstraStep(-1);
  }




  function runKruskal(){
    if (directed){
      alert("For MST we don't consider directed graphs");
      return;
    }
    const result=Kruskal(nodes,edges,directed);
    console.log(result);
    setMSTResult(result);
    
  }

  function runTarjan() {
    if (directed) {
      alert("Tarjan works only for undirected graphs");
      return;
    }

    const result = tarjan(nodes, edges, directed);
    console.log(result);
    setTarjanResult(result);
  }

  useEffect(()=>{
    if (!isBfsPlaying){
      return;
    }

    const timer=setInterval(() => { 
      setBfsStep((step) => { 
        if (!BfsResult || step>=BfsResult.order.length-1){
          setIsBfsPlaying(false);
          return step;
        }

        return step+1;
       })
     },800);
    
    
     return ()=>clearInterval(timer);


     /*
      Purpose:

          setInterval() repeatedly advances the animation every 800 milliseconds.
          
          clearInterval(timer) stops that repeating process.

          React runs the returned cleanup function when:

              The component unmounts, such as after logout.

              The effect runs again because its dependencies change.

              Playback is paused and the effect is cleaned up.

      Without it, old timers could keep running in the background, causing unnecessary updates or multiple animation timers after restarting playback.
      
    */
  },[isBfsPlaying,BfsResult])

  useEffect(() => {
    if (!isDfsPlaying) {
      return;
    }

    const timer = setInterval(() => {
      setDfsStep((step) => {
        if (!DfsResult || step >= DfsResult.order.length - 1) {
          setIsDfsPlaying(false);
          return step;
        }

        return step + 1;
      });
    }, 800);

    return () => clearInterval(timer);
  }, [isDfsPlaying, DfsResult]);

  useEffect(()=>{
    if (!isDijkstraPlaying){
      return;
    }

    const timer=setInterval(()=>{
      setDijkstraStep((step)=>{
        if (!DijkstraResult || step >= DijkstraResult.order.length-1){
          setIsDijkstraPlaying(false);
          return step;
        }
        return step+1;
      });
    },800)

    return ()=> clearInterval(timer);
  },[isDijkstraPlaying,DijkstraResult]);
  

  return {
    nodes,
    edges,

    vertex,
    setVertex,

    source,
    setSource,

    weight,
    setWeight,

    target,
    setTarget,

    deleteNode,
    setDeleteNode,

    deleteSource,
    setDeleteSource,

    deleteTarget,
    setDeleteTarget,

    deleteWeight,
    setDeleteWeight,

    directed,
    setDirected:changeDirectedMode,

    addNode,
    addEdge,
    removeNode,
    removeEdge,
    clearGraph,
    clearTraversal,

    startBFS,
    setStartBFS,
    runBFS,
    bfsResult: BfsResult,

    startDFS,
    setStartDFS,
    runDFS,
    dfsResult: DfsResult,

    startDijkstra,
    setStartDijkstra,
    runDijkstra,
    dijkstraResult: DijkstraResult,

    runKruskal,
    mstResult: MSTResult,
    setMSTResult,


    runTarjan,
    tarjanResult:tarjanResult,
    setTarjanResult,

    bfsStep,
    isBfsPlaying,
    nextBfsStep,
    playBfs,
    pauseBfs,
    resetBfs,

    dfsStep,
    isDfsPlaying,
    nextDfsStep,
    playDfs,
    pauseDfs,
    resetDfs,

    dijkstraStep,
    isDijkstraPlaying,
    nextDijkstraStep,
    playDijkstra,
    pauseDijkstra,
    resetDijkstra,
    replaceGraph,
  };
}
