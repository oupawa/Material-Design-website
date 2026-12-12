import projectItemsData from '../data/projects.json';

export interface ProjectItem {
  id: string;
  name: string;
  tagline: string;
  description: string;
  status: 'Active' | 'Maintained' | 'Experimental' | 'Archived';
  featured?: boolean;
  techStack: string[];
  repoUrl?: string;
  demoUrl?: string;
  icon: string;
  stats?: string;
}

export const projectsConfig: {
  title: string;
  subtitle: string;
  items: ProjectItem[];
} = {
  title: '开源与作品',
  subtitle: '用工程与设计美学打磨的工具、主题与边缘计算实验',
  items: projectItemsData as ProjectItem[],
};
