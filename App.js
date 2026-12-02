import React, { useState } from "react";

import DogActivityPage from "./dog-activity/DogActivityPage";
import TrainingPage from "./training-page/TrainingPage";
import "./common/styles/TrainingPage.css";

function App() {
  const [page, setPage] = useState("training");

  return (
    page === "dogActivity" ? (
      <DogActivityPage onBack={() => setPage("training")} />
    ) : (
      <TrainingPage onOpenDogActivity={() => setPage("dogActivity")} />
    )
  );
}

export default App;
