// First part neutral grey, the others their own colour, so the overview list
// and the 3D views can be matched at a glance
export const PART_COLORS = ['#b9c3c2', '#f59e0b', '#6366f1', '#ec4899', '#22c55e', '#0ea5e9']

export const partColor = (index) => PART_COLORS[index % PART_COLORS.length]
