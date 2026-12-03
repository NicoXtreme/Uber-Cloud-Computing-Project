# Uber Ride-Sharing System

This project consists of the analysis, design, and progressive development of a distributed system inspired by **Uber's ride-sharing platform**, developed for the **Cloud Computing** course at the Universidad Distrital Francisco José de Caldas.

The project is organized into four deliveries and a final integrated report, progressively addressing the requirements, software architecture, cloud architecture, scalability, resilience, and implementation of the system.

---

## Deliveries

### Delivery 1 — Requirements & Workload Model

The first delivery focuses on the **requirements specification and workload modeling** of the proposed ride-sharing system.

This delivery establishes the functional and non-functional requirements, identifies the main actors and use cases, defines the system boundaries, and characterizes the expected workload under normal and peak operating conditions.

The workload analysis considers a large-scale scenario with **more than 100,000 simultaneous active rides**, establishing the basis for the architectural decisions that will be developed in the following deliveries.

**Deliverables:**

- Requirements specification.
- Workload model.
- System scope and boundaries.
- Actors and use cases.
- Functional and non-functional requirements.
- Supporting references.

---

### Delivery 2 — Software Architecture

The second delivery focuses on the **software architecture and system design** of the proposed ride-sharing platform.

This delivery translates the requirements and workload model established in Delivery 1 into a distributed, event-driven architecture composed of eight independently deployable microservices. It defines service responsibilities, system interactions, API contracts, data ownership boundaries, communication patterns, and key architectural decisions to support scalability, reliability, and high availability.

The proposed architecture follows a cloud-independent approach, establishing the foundation for its infrastructure mapping and deployment in AWS in the following delivery.

**Deliverables:**

- System context and architecture diagrams.
- Software architecture and service decomposition.
- Service catalog, responsibilities, and API specifications.
- Data architecture and ownership boundaries.
- Synchronous and asynchronous communication design.
- Architecture Decision Records (ADRs).
- Functional and non-functional requirements traceability.
- Supporting references.

---

### Delivery 3 — Cloud Architecture & Scalability

The third delivery focuses on the **AWS cloud architecture, infrastructure design, scalability, and cost estimation** of the proposed ride-sharing platform.

This delivery translates the eight microservices defined in Delivery 2 into an AWS infrastructure designed across three Availability Zones, using Amazon ECS with Fargate, RDS, DynamoDB, ElastiCache, S3, and managed networking, messaging, security, and monitoring services.

The architecture includes capacity planning, Auto Scaling strategies, and a **20× workload growth analysis**, supported by monthly cost estimates generated using AWS Pricing Calculator.

**Deliverables:**

- AWS cloud architecture and infrastructure diagrams.
- Compute sizing and Auto Scaling policies.
- Networking and security design.
- Database, storage, and caching infrastructure.
- Messaging and asynchronous communication.
- Monitoring, logging, and observability.
- 20× workload growth analysis.
- AWS cost estimation and supporting evidence.

---

### Delivery 4 — Prototype, Resilience & Final Architecture

The fourth delivery focuses on the **implementation, integration, validation, and resilience analysis** of the proposed ride-sharing platform.

This delivery transforms the software and cloud architectures defined in the previous deliveries into a functional prototype composed of eight interconnected microservices, implementing REST APIs, asynchronous event-driven communication, independent data ownership, authentication, and fault-tolerance mechanisms.

The prototype was developed using **Node.js, TypeScript, Express, Docker, PostgreSQL, PostGIS, DynamoDB, Redis, and SQS**, with AWS CDK used to define the proposed cloud infrastructure.

The final implementation was deployed and validated locally using **Floci**, an AWS emulation environment that enabled the execution of all eight microservices through ECS, together with API Gateway, RDS, DynamoDB, and SQS, without requiring an active AWS account.

The validation covers the complete ride lifecycle, including account management, fare estimation, ride requests, driver matching, trip management, simulated payment processing, feedback, safety incidents, and notifications.

Resilience mechanisms include transactional outbox, idempotency, message retries, dead-letter queues, health checks, and recovery from dependency interruptions.

**Deliverables:**

- Functional implementation of the eight microservices.
- REST API and event contract implementation.
- Docker containerization and service integration.
- Infrastructure as Code using AWS CDK.
- CI/CD pipelines and automated validation.
- Local deployment using Floci.
- End-to-end ride lifecycle validation.
- Instance, Availability Zone, and database failure analysis.
- Messaging reliability and recovery tests.
- Performance measurements and quantitative analysis.
- Revised software and cloud architecture.
- Final cost breakdown.
- Implementation and testing evidence.
- Lessons learned and conclusions.

**Validation Results:**

- 8 microservices running through Floci ECS.
- 3 successful end-to-end scenarios.
- 259 successful regression checks.
- 15 successful messaging and outbox checks.
- 1,350 successful HTTP requests during performance testing.
- Successful TypeScript build, lint, OpenAPI, and event contract validations.

---

### Final Delivery — Integrated Report & System Validation

The final delivery consolidates the **requirements, architectural decisions, cloud infrastructure design, prototype implementation, resilience analysis, performance evaluation, and cost estimation** developed throughout the four previous deliveries.

This report presents a comprehensive view of the ride-sharing platform, establishing traceability between the initial system requirements, the proposed software architecture, the AWS infrastructure design, and the functional prototype validated using Floci.

The final analysis evaluates the architectural decisions, scalability strategies, communication mechanisms, fault-tolerance capabilities, and economic feasibility of the proposed system under both the initial workload and the 20× growth scenario.

The estimated AWS infrastructure costs are:

| Scenario | Estimated Monthly Cost |
| --- | ---: |
| Initial workload | USD 60,561.04 |
| 20× workload growth | USD 810,742.77 |

These estimates represent the proposed production infrastructure, while the functional and performance results correspond to the local Floci deployment.

The final delivery also summarizes the experimental results, implementation limitations, lessons learned, and recommendations for a future production deployment on AWS.

**Deliverables:**

- Final integrated project report.
- Consolidated requirements and workload model.
- Final software architecture.
- Final AWS cloud architecture.
- Prototype implementation and validation.
- Resilience and fault-tolerance analysis.
- Performance evaluation and scalability analysis.
- Consolidated AWS cost estimation.
- Lessons learned and future improvements.
- Final project presentation.
- Functional system demonstration.
- Supporting technical documentation and experimental evidence.

---

## Team

* **Ortiz Luna Nicolás Francisco**
* **Moreno Barragán Jhonatan David**
* **Gaitán Castañeda Luna Valeria**
* **Ochoa Silva Jonathan Felipe**

---

## Course

**Cloud Computing**

**Universidad Distrital Francisco José de Caldas**

**Ingeniería de Sistemas**

**2026-III**
