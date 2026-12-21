export interface TeamSquad {
  name: string;
  battingOrder: string[];
  bowlingAttack: string[];
}

/** Demo squads. The simulator only needs names; no real player data is used. */
export const SQUADS: Record<string, TeamSquad> = {
  India: {
    name: "India",
    battingOrder: [
      "Rohit Sharma",
      "Shubman Gill",
      "Virat Kohli",
      "Suryakumar Yadav",
      "Rishabh Pant",
      "Hardik Pandya",
      "Ravindra Jadeja",
      "Axar Patel",
      "Kuldeep Yadav",
      "Jasprit Bumrah",
      "Arshdeep Singh",
    ],
    bowlingAttack: [
      "Jasprit Bumrah",
      "Arshdeep Singh",
      "Kuldeep Yadav",
      "Ravindra Jadeja",
      "Hardik Pandya",
    ],
  },
  Australia: {
    name: "Australia",
    battingOrder: [
      "Travis Head",
      "David Warner",
      "Mitchell Marsh",
      "Glenn Maxwell",
      "Marcus Stoinis",
      "Tim David",
      "Matthew Wade",
      "Pat Cummins",
      "Mitchell Starc",
      "Adam Zampa",
      "Josh Hazlewood",
    ],
    bowlingAttack: [
      "Mitchell Starc",
      "Josh Hazlewood",
      "Pat Cummins",
      "Adam Zampa",
      "Glenn Maxwell",
    ],
  },
};

export function squadFor(team: string): TeamSquad {
  const squad = SQUADS[team];
  if (!squad) throw new Error(`No demo squad registered for team "${team}"`);
  return squad;
}
